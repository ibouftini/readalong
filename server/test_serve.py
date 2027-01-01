"""Tests of the readalong service that need no voice model: run on Linux, macOS and Windows alike.

    python -m unittest discover -s server -p 'test_*.py'

The service is started as the plugin starts it, on a free port, with a silent player
(READALONG_PLAYER=null) that takes a sound's length to play it. Sentences are made by a small
speech server of the test's own, as for a user who brings their own.
"""

from __future__ import annotations

import hashlib
import http.client
import io
import json
import os
import random
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import unittest.mock
import urllib.error
import urllib.request
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
SERVE = HERE / 'serve.py'
CHIMES = HERE.parent / 'assets' / 'chimes'


def free_port() -> int:
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


def silence(ms: int) -> bytes:
    out = io.BytesIO()
    with wave.open(out, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(24000)
        w.writeframes(b'\0\0' * (24 * ms))
    return out.getvalue()


class Upstream(BaseHTTPRequestHandler):
    """A speech server of the user's own: half a second of silence per sentence, its words timed."""

    def do_POST(self) -> None:
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if body.get('voice') == 'missing':
            self.send_response(400)
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        # A voice that takes its time: a sentence still being made when the voice would idle out.
        if body.get('voice') == 'slow':
            time.sleep(8)
        # A sentence that says it is long plays long enough for the microphone to start meanwhile.
        audio = silence(3000 if 'long' in str(body['input']).lower() else 500)
        starts = ','.join(str(i * 100) for i, _ in enumerate(str(body['input']).split()))
        self.send_response(200)
        self.send_header('Content-Type', 'audio/wav')
        self.send_header('X-Word-Starts', starts)
        self.send_header('Content-Length', str(len(audio)))
        self.end_headers()
        self.wfile.write(audio)

    def log_message(self, *args: object) -> None:
        pass


class ServiceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.data = Path(tempfile.mkdtemp(prefix='readalong-test-'))
        shutil.copytree(CHIMES, cls.data / 'chimes')
        cls.port = free_port()
        cls.url = f'http://127.0.0.1:{cls.port}'
        # The microphone records while this file exists.
        cls.mic = cls.data / 'mic-on'
        cls.env = {**os.environ, 'READALONG_PLAYER': 'null', 'READALONG_IDLE_MINUTES': '5', 'READALONG_SESSION_GRACE_S': '600', 'READALONG_MIC': f'file:{cls.mic}'}
        cls.env.pop('READALONG_TOKEN', None)
        cls.upstream = ThreadingHTTPServer(('127.0.0.1', 0), Upstream)
        threading.Thread(target=cls.upstream.serve_forever, daemon=True).start()
        cls.upstream_url = f'http://127.0.0.1:{cls.upstream.server_address[1]}'
        started = cls.serve('start', '--data', str(cls.data), '--port', str(cls.port))
        if started.returncode != 0:
            raise RuntimeError(f'the service did not start: {started.stderr}')
        cls.token = (cls.data / 'token').read_text().strip()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.serve('stop', '--data', str(cls.data), '--port', str(cls.port))
        cls.upstream.shutdown()
        shutil.rmtree(cls.data, ignore_errors=True)

    @classmethod
    def serve(cls, *args: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run([sys.executable, '-I', str(SERVE), *args], capture_output=True, text=True, env=cls.env, timeout=90, check=False)

    def ask(self, route: str, body: dict, headers: dict | None = None) -> tuple[int, dict]:
        request = urllib.request.Request(
            f'{self.url}{route}',
            data=json.dumps(body).encode(),
            headers={'Content-Type': 'application/json', 'X-Readalong-Token': self.token, **(headers or {})},
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as err:
            return err.code, json.loads(err.read() or b'{}')

    def clip(self, text: str = 'One two three.') -> dict:
        status, made = self.ask('/v1/clips', {'input': text, 'voice': 'af_heart', 'speed': 1, 'upstream': self.upstream_url})
        self.assertEqual(status, 200, made)
        return made

    def wait(self, play: str, owner: str, seconds: float = 10) -> str:
        status, said = self.ask('/v1/wait', {'play': play, 'owner': owner, 'seconds': seconds})
        self.assertEqual(status, 200, said)
        return said['state']

    def test_health_names_the_service(self) -> None:
        with urllib.request.urlopen(f'{self.url}/health', timeout=5) as response:
            said = json.loads(response.read())
        self.assertEqual(said['service'], 'readalong')
        self.assertEqual(said['protocol'], 6)
        self.assertFalse(said['model'])

    def test_a_second_start_finds_it_running(self) -> None:
        self.assertEqual(self.serve('start', '--data', str(self.data), '--port', str(self.port)).returncode, 0)

    def test_a_start_where_another_program_has_the_port_says_so(self) -> None:
        port = urllib.parse.urlsplit(self.upstream_url).port
        started = self.serve('start', '--data', str(self.data), '--port', str(port), '--seconds', '1')
        self.assertEqual((started.returncode, 'used by another program' in started.stderr), (3, True))

    def test_the_token_is_the_users_alone(self) -> None:
        if os.name != 'nt':
            self.assertEqual((self.data / 'token').stat().st_mode & 0o777, 0o600)
        status, said = self.ask('/v1/claim', {'owner': 'x'}, {'X-Readalong-Token': 'wrong'})
        self.assertEqual((status, said['code']), (401, 'token'))

    def test_a_web_page_is_refused(self) -> None:
        # "null" is what a page in a frame shut off from its site gives.
        for origin in ('https://example.com', 'null', 'https://127.0.0.1.example.com', 'http://localhost@example.com'):
            self.assertEqual(self.ask('/v1/claim', {'owner': 'x'}, {'Origin': origin})[0], 403, origin)
        for origin in ('http://localhost:3000', 'http://127.0.0.1', 'http://[::1]:8000'):
            self.assertEqual(self.ask('/v1/claim', {'owner': 'x', 'yields': True}, {'Origin': origin})[0], 200, origin)
        status, _ = self.ask('/v1/claim', {'owner': 'x'}, {'Host': 'example.com'})
        self.assertEqual(status, 403)

    def test_a_sentence_is_made_once_and_kept(self) -> None:
        first = self.clip('Made once, kept after.')
        again = self.clip('Made once, kept after.')
        self.assertEqual(first['clip'], again['clip'])
        self.assertEqual(first['words'], [0, 100, 200, 300])
        self.assertEqual(first['ms'], 500)

    def test_a_server_that_refuses_says_so(self) -> None:
        status, said = self.ask('/v1/clips', {'input': 'Hi.', 'voice': 'missing', 'upstream': self.upstream_url})
        self.assertEqual((status, said['code']), (502, 'server-refused'))
        status, said = self.ask('/v1/clips', {'input': 'Hi.', 'upstream': f'http://127.0.0.1:{free_port()}'})
        self.assertEqual((status, said['code']), (502, 'server-down'))

    def test_a_request_too_large_is_refused_before_it_is_read(self) -> None:
        with socket.create_connection(('127.0.0.1', self.port), timeout=10) as client:
            client.sendall(f'POST /v1/clips HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Readalong-Token: {self.token}\r\nContent-Length: {1 << 30}\r\n\r\n'.encode())
            self.assertIn(b' 413 ', client.recv(4096).split(b'\r\n')[0])

    def test_a_language_the_voice_does_not_read_is_refused(self) -> None:
        status, said = self.ask('/v1/clips', {'input': 'こんにちは。', 'voice': 'af_heart', 'lang': 'ja'})
        self.assertEqual((status, said['code']), (400, 'unknown-language'))

    def test_without_the_model_the_bundled_voice_is_missing(self) -> None:
        status, said = self.ask('/v1/clips', {'input': 'Hi.', 'voice': 'af_heart'})
        self.assertEqual((status, said['code']), (503, 'no-model'))

    def test_a_reading_plays_to_its_end(self) -> None:
        made = self.clip('Played to its end.')
        self.assertTrue(self.ask('/v1/claim', {'owner': 'end', 'yields': False})[1]['granted'])
        status, play = self.ask('/v1/play', {'clip': made['clip'], 'owner': 'end'})
        self.assertEqual((status, play['state']), (200, 'playing'))
        started = time.monotonic()
        self.assertEqual(self.wait(play['play'], 'end'), 'done')
        self.assertGreater(time.monotonic() - started, 0.3)
        self.ask('/v1/release', {'owner': 'end'})

    def test_only_the_reading_heard_plays_and_a_stop_ends_it(self) -> None:
        made = self.clip('Only one at a time.')
        status, said = self.ask('/v1/play', {'clip': made['clip'], 'owner': 'nobody'})
        self.assertEqual((status, said['code']), (409, 'not-heard'))
        self.ask('/v1/claim', {'owner': 'a', 'yields': False})
        _, play = self.ask('/v1/play', {'clip': made['clip'], 'owner': 'a'})
        self.ask('/v1/stop', {'owner': 'a'})
        self.assertEqual(self.wait(play['play'], 'a'), 'stopped')
        self.ask('/v1/release', {'owner': 'a'})

    def test_an_answer_read_automatically_gives_way_and_a_press_takes_the_voice(self) -> None:
        made = self.clip('Heard first.')
        self.ask('/v1/claim', {'owner': 'first', 'yields': False})
        _, play = self.ask('/v1/play', {'clip': made['clip'], 'owner': 'first'})
        self.assertFalse(self.ask('/v1/claim', {'owner': 'auto', 'yields': True})[1]['granted'])
        # The chime of the answer that gave way sounds over the reading, which plays on.
        _, chime = self.ask('/v1/play', {'sound': 'rise', 'owner': 'auto', 'overlay': True})
        self.assertEqual(chime['state'], 'playing')
        self.assertTrue(self.ask('/v1/claim', {'owner': 'press', 'yields': False})[1]['granted'])
        self.assertEqual(self.wait(play['play'], 'first'), 'taken')
        self.ask('/v1/release', {'owner': 'press'})
        # With nothing heard, an answer read automatically may be.
        self.assertTrue(self.ask('/v1/claim', {'owner': 'later', 'yields': True})[1]['granted'])
        self.ask('/v1/release', {'owner': 'later'})

    def test_each_chime_plays_to_its_end_and_no_other_name_does(self) -> None:
        for name in ('rise', 'ripple', 'chord'):
            _, play = self.ask('/v1/play', {'sound': name, 'owner': f'pick-{name}', 'overlay': True})
            self.assertEqual(self.wait(play['play'], f'pick-{name}'), 'done')
        # A session still open on 0.2.3 asks for its one chime by this name.
        self.assertEqual(self.ask('/v1/play', {'sound': 'chime', 'owner': 'former', 'overlay': True})[1]['state'], 'playing')
        for name in ('off', '', '../token', 'rise.wav'):
            status, said = self.ask('/v1/play', {'sound': name, 'owner': 'pick', 'overlay': True})
            self.assertEqual((status, said['code']), (404, 'unknown-sound'), name)

    def test_a_chime_picked_replaces_the_last_one_picked_and_nothing_else(self) -> None:
        _, made = self.ask('/v1/clips', {'input': 'Read on.', 'voice': 'x', 'speed': 1, 'upstream': self.upstream_url})
        self.ask('/v1/claim', {'owner': 'reader', 'yields': False})
        _, reading = self.ask('/v1/play', {'clip': made['clip'], 'owner': 'reader'})
        _, other = self.ask('/v1/play', {'sound': 'chord', 'owner': 'another-answer', 'overlay': True})
        _, first = self.ask('/v1/play', {'sound': 'chord', 'owner': 'chime-pick', 'overlay': True})
        _, second = self.ask('/v1/play', {'sound': 'rise', 'owner': 'chime-pick', 'overlay': True})
        self.assertEqual(self.wait(first['play'], 'chime-pick'), 'stopped')
        self.assertEqual(self.wait(second['play'], 'chime-pick'), 'done')
        self.assertEqual(self.wait(other['play'], 'another-answer'), 'done')
        self.assertIn(self.wait(reading['play'], 'reader'), ('playing', 'done'))
        self.ask('/v1/release', {'owner': 'reader'})

    def test_no_name_of_a_session_is_written_down(self) -> None:
        self.assertEqual(self.ask('/v1/session', {'session': 'one', 'open': True, 'name': 'Zanzibar'})[0], 200)
        made = self.clip('Zanzibar.')
        self.ask('/v1/claim', {'owner': 'named', 'yields': False})
        _, play = self.ask('/v1/play', {'clip': made['clip'], 'owner': 'named', 'session': 'one'})
        self.assertEqual(self.wait(play['play'], 'named'), 'done')
        self.assertTrue(self.ask('/v1/session', {'session': 'one', 'open': True, 'name': 'Zanzibar'})[1]['last'])
        # What goes wrong is logged without it too.
        self.ask('/v1/clips', {'input': 'Zanzibar.', 'voice': 'missing', 'upstream': self.upstream_url})
        self.ask('/v1/play', {'clip': 'none', 'owner': 'Zanzibar', 'session': 'one'})
        self.ask('/v1/release', {'owner': 'named'})
        self.ask('/v1/session', {'session': 'one', 'open': False})
        kept = [path for path in self.data.rglob('*') if path.is_file()]
        self.assertIn('server.log', [path.name for path in kept])
        for path in kept:
            self.assertNotIn(b'zanzibar', (str(path).encode() + path.read_bytes()).lower(), path)

    def test_a_reading_between_sentences_is_still_heard(self) -> None:
        self.ask('/v1/claim', {'owner': 'reader', 'yields': False})
        self.assertFalse(self.ask('/v1/claim', {'owner': 'other', 'yields': True})[1]['granted'])
        self.ask('/v1/release', {'owner': 'reader'})
        self.assertTrue(self.ask('/v1/claim', {'owner': 'other', 'yields': True})[1]['granted'])
        self.ask('/v1/release', {'owner': 'other'})

    def test_a_microphone_that_starts_recording_stops_the_reading_for_good(self) -> None:
        made = self.clip('A long sentence, read while the microphone starts.')
        self.ask('/v1/claim', {'owner': 'dictated', 'yields': False})
        _, play = self.ask('/v1/play', {'clip': made['clip'], 'owner': 'dictated'})
        try:
            time.sleep(0.8)  # the microphone is seen off first
            self.mic.touch()
            started = time.monotonic()
            self.assertEqual(self.wait(play['play'], 'dictated'), 'mic')
            self.assertLess(time.monotonic() - started, 1.5)
            for route, body in (('/v1/play', {'clip': made['clip'], 'owner': 'dictated'}), ('/v1/claim', {'owner': 'dictated', 'yields': False})):
                status, said = self.ask(route, body)
                self.assertEqual((status, said.get('code')), (409, 'mic'), route)
            # While it records, an answer read automatically is not; a press is.
            self.assertEqual(self.ask('/v1/claim', {'owner': 'auto', 'yields': True})[1], {'granted': False, 'reason': 'mic'})
            self.assertTrue(self.ask('/v1/claim', {'owner': 'press', 'yields': False})[1]['granted'])
            _, pressed = self.ask('/v1/play', {'clip': self.clip('Read during a call.')['clip'], 'owner': 'press'})
            self.assertEqual(self.wait(pressed['play'], 'press'), 'done')
            self.ask('/v1/release', {'owner': 'press'})
        finally:
            self.mic.unlink(missing_ok=True)

    def test_a_reading_that_ignores_the_microphone_plays_on(self) -> None:
        made = self.clip('A long sentence, read whatever records.')
        self.ask('/v1/claim', {'owner': 'deaf', 'yields': False, 'ignores_mic': True})
        _, play = self.ask('/v1/play', {'clip': made['clip'], 'owner': 'deaf'})
        try:
            time.sleep(0.8)  # the microphone would be seen off first
            self.mic.touch()
            self.assertEqual(self.wait(play['play'], 'deaf'), 'done')
            # Read automatically too, while it records.
            self.ask('/v1/release', {'owner': 'deaf'})
            self.assertTrue(self.ask('/v1/claim', {'owner': 'unheeding', 'yields': True, 'ignores_mic': True})[1]['granted'])
            self.mic.unlink()
            # The next claim is heard by its own rule, as is the same reading asked again.
            self.ask('/v1/claim', {'owner': 'unheeding', 'yields': False})
            _, play = self.ask('/v1/play', {'clip': made['clip'], 'owner': 'unheeding'})
            time.sleep(0.8)
            self.mic.touch()
            self.assertEqual(self.wait(play['play'], 'unheeding'), 'mic')
        finally:
            self.mic.unlink(missing_ok=True)

    def test_what_the_microphone_does_is_changed_without_taking_the_voice(self) -> None:
        made = self.clip('A long sentence, another session\'s.')
        self.ask('/v1/claim', {'owner': 'first', 'yields': False})
        self.ask('/v1/claim', {'owner': 'second', 'yields': False})
        _, play = self.ask('/v1/play', {'clip': made['clip'], 'owner': 'second'})
        try:
            # Said by a reading no longer heard, it changes nothing for the one that is.
            self.assertEqual(self.ask('/v1/mic', {'owner': 'first', 'ignores_mic': True}), (200, {}))
            time.sleep(0.8)
            self.mic.touch()
            self.assertEqual(self.wait(play['play'], 'second'), 'mic')
            self.mic.unlink()
            # Said by the one heard, it holds from then on, and the sentence being said goes on.
            self.ask('/v1/claim', {'owner': 'third', 'yields': False})
            _, play = self.ask('/v1/play', {'clip': made['clip'], 'owner': 'third'})
            time.sleep(0.8)
            self.assertEqual(self.ask('/v1/mic', {'owner': 'third', 'ignores_mic': True}), (200, {}))
            self.mic.touch()
            self.assertEqual(self.wait(play['play'], 'third'), 'done')
            self.ask('/v1/release', {'owner': 'third'})
        finally:
            self.mic.unlink(missing_ok=True)

    def test_a_look_at_the_microphone_under_way_does_not_stop_a_reading_that_ignores_it(self) -> None:
        sys.path.insert(0, str(HERE))
        try:
            import serve
        finally:
            sys.path.pop(0)
        looks = 0

        def mic() -> bool:
            # The second look is slow, as Windows' is from WSL: the reading starts to ignore it meanwhile.
            nonlocal looks
            looks += 1
            if looks == 2:
                voice.claim('reader', False, True)
            return looks >= 2

        voice, stopped = serve.Voice(mic), threading.Event()
        voice.claim('reader', False)
        with unittest.mock.patch.object(serve, 'MIC_EVERY_S', 0.01):
            watch = threading.Thread(target=voice.watch_mic, args=(stopped,), daemon=True)
            watch.start()
            time.sleep(0.3)
            stopped.set()
            watch.join(5)
        self.assertEqual(looks, 2)
        self.assertEqual(voice.claim('reader', False, True), (True, ''))

    def test_a_microphone_opened_just_after_an_automatic_answer_found_it_free_stops_it(self) -> None:
        serve = the_service()
        for yields, is_stopped in ((True, True), (False, False)):
            is_recording = False
            voice, stopped = serve.Voice(lambda: is_recording), threading.Event()
            voice.claim('reader', yields)
            # Opened before the service's own first look, which for a reading started by hand is a call under way.
            is_recording = True
            with unittest.mock.patch.object(serve, 'MIC_EVERY_S', 0.01), unittest.mock.patch.object(serve, 'log'):
                watch = threading.Thread(target=voice.watch_mic, args=(stopped,), daemon=True)
                watch.start()
                time.sleep(0.3)
                stopped.set()
                watch.join(5)
            self.assertEqual('reader' in voice.hushed, is_stopped, f'yields: {yields}')

    def test_a_reading_with_the_microphone_off_plays_on(self) -> None:
        made = self.clip('A long sentence, with nobody recording.')
        self.ask('/v1/claim', {'owner': 'quiet', 'yields': False})
        _, play = self.ask('/v1/play', {'clip': made['clip'], 'owner': 'quiet'})
        self.assertEqual(self.wait(play['play'], 'quiet'), 'done')
        self.ask('/v1/release', {'owner': 'quiet'})


class MicCheckTest(unittest.TestCase):
    def test_recording_the_speakers_is_not_a_microphone(self) -> None:
        sys.path.insert(0, str(HERE))
        try:
            import serve
        finally:
            sys.path.pop(0)

        def node(kind: str, **props: object) -> dict:
            return {'type': 'PipeWire:Interface:Node', 'info': {'state': 'running', 'props': {'media.class': kind, **props}}}

        # A screen recorder taking the desktop's sound (as ffmpeg and OBS do through PipeWire).
        self.assertFalse(serve.is_recording(node('Stream/Input/Audio', **{'stream.capture.sink': True})))
        self.assertFalse(serve.is_recording(node('Stream/Input/Audio', **{'target.object': 'speakers.monitor'})))
        # A program recording a microphone, and the microphone itself.
        self.assertTrue(serve.is_recording(node('Stream/Input/Audio', **{'target.object': 'alsa_input.mic'})))
        self.assertTrue(serve.is_recording(node('Stream/Input/Audio')))
        self.assertTrue(serve.is_recording(node('Audio/Source')))
        # Nothing records while idle.
        idle = node('Stream/Input/Audio')
        idle['info']['state'] = 'suspended'
        self.assertFalse(serve.is_recording(idle))

    def test_hey_siri_listening_on_a_mac_is_not_a_recording(self) -> None:
        sys.path.insert(0, str(HERE))
        try:
            import serve
        finally:
            sys.path.pop(0)
        # Each program CoreAudio knows, by its number: its bundle identifier, and whether it takes input.
        programs = {11: ['com.apple.CoreSpeech', 1], 12: ['us.zoom.xos', 0], 13: ['', 0]}
        mac = object.__new__(serve.MacMic)  # without CoreAudio, so on any system
        mac._get = lambda target, selector, scope='glob': list(programs) if selector == 'prs#' else [programs[target][1]]
        mac._bundle = lambda program: programs[program][0]
        self.assertFalse(mac.is_live())
        # A call, with "Hey Siri" listening or not, and a program with no bundle, as a command-line one.
        programs[12][1] = 1
        self.assertTrue(mac.is_live())
        programs[11][1] = 0
        self.assertTrue(mac.is_live())
        programs[12][1], programs[13][1] = 0, 1
        self.assertTrue(mac.is_live())

    def test_this_system_can_be_asked_whether_a_microphone_records(self) -> None:
        sys.path.insert(0, str(HERE))
        try:
            import serve
        finally:
            sys.path.pop(0)
        saved = os.environ.pop('READALONG_MIC', None)
        try:
            check = serve.mic_check()
            self.assertIn(check(), (True, False, None))
        finally:
            if saved is not None:
                os.environ['READALONG_MIC'] = saved


def the_service() -> Any:
    """serve.py itself, for what can be tested without running it."""
    sys.path.insert(0, str(HERE))
    try:
        import serve
    finally:
        sys.path.pop(0)
    return serve


class Clock:
    """Time that passes only when a test says so: serve.py's `time` in a test."""

    def __init__(self) -> None:
        self.now = 1000.0

    def monotonic(self) -> float:
        return self.now

    def __getattr__(self, name: str) -> Any:
        return getattr(time, name)


class Player:
    """A player's process in a test: its sound goes on until it is told to end."""

    def __init__(self, command: list[str], **_: object) -> None:
        self.name = command[0]
        self.returncode: int | None = None
        self.over = threading.Event()

    def end(self, code: int = 0) -> None:
        self.returncode = code
        self.over.set()

    def terminate(self) -> None:
        self.end(-15)

    def kill(self) -> None:
        self.end(-9)

    def communicate(self, timeout: float | None = None) -> tuple[bytes, bytes]:
        if not self.over.wait(timeout):
            raise subprocess.TimeoutExpired(self.name, timeout or 0)
        return b'', b'it broke'


class VoiceCase(unittest.TestCase):
    """The one voice, its players and its clock the test's own."""

    def setUp(self) -> None:
        self.serve = the_service()
        self.clock = Clock()
        self.started: list[Player] = []
        self.patch(self.serve, 'time', self.clock)
        self.patch(self.serve, 'log', lambda message: None)
        self.patch(self.serve, 'player_names', lambda: ['player'])
        self.patch(self.serve, 'player_command', lambda name, path, seconds: [name])
        self.patch(self.serve.subprocess, 'Popen', self.start)
        self.voice = self.serve.Voice()

    def patch(self, where: Any, name: str, by: Any) -> None:
        patched = unittest.mock.patch.object(where, name, by)
        patched.start()
        self.addCleanup(patched.stop)

    def start(self, command: list[str], **_: object) -> Player:
        self.started.append(Player(command))
        self.addCleanup(self.started[-1].end)
        return self.started[-1]


class VoiceTest(VoiceCase):
    def play(self) -> Any:
        return self.voice.play(Path('x.wav'), 1, 'reader', 'auto', False)

    def test_a_stop_pressed_before_the_player_has_started_is_heeded(self) -> None:
        self.voice.claim('reader', False)

        def command(*_: object) -> list[str]:
            self.voice.stop('reader')
            return ['player']

        self.patch(self.serve, 'player_command', command)
        play = self.play()
        self.assertTrue(play.done.wait(5), 'it plays on')
        self.assertEqual((play.state, self.started), ('stopped', []))

    def test_a_stop_pressed_as_the_player_starts_is_heeded(self) -> None:
        self.voice.claim('reader', False)

        def popen(command: list[str], **_: object) -> Player:
            self.voice.stop('reader')
            return self.start(command)

        self.patch(self.serve.subprocess, 'Popen', popen)
        play = self.play()
        self.assertTrue(play.done.wait(5), 'it plays on')
        self.assertEqual((play.state, self.started[0].returncode), ('stopped', -15))

    def test_a_session_killed_while_it_read_does_not_hold_the_voice(self) -> None:
        self.voice.claim('reader', False)
        play = self.play()
        self.clock.now += 60
        self.assertEqual(self.voice.claim('answer', True), (False, 'heard'), 'a long sentence was cut off')
        self.started[0].end()
        self.assertTrue(play.done.wait(5))
        # Between two sentences it is still heard; silent for a minute, it has gone.
        self.assertEqual(self.voice.claim('answer', True), (False, 'heard'))
        self.clock.now += 60
        self.assertEqual(self.voice.claim('answer', True), (True, ''))

    def test_a_player_that_fails_is_left_out_for_a_while(self) -> None:
        self.patch(self.serve, 'player_names', lambda: ['broken', 'working'])
        self.patch(self.serve, 'is_installed', lambda name: True)

        def popen(command: list[str], **_: object) -> Player:
            player = self.start(command)
            player.end(1 if player.name == 'broken' else 0)
            return player

        self.patch(self.serve.subprocess, 'Popen', popen)
        self.voice.claim('reader', False)
        for wait, tried in ((0, ['broken', 'working']), (0, ['working']), (600, ['broken', 'working'])):
            self.clock.now += wait
            self.started.clear()
            play = self.play()
            self.assertTrue(play.done.wait(5))
            self.assertEqual((play.state, [player.name for player in self.started]), ('done', tried))

    def test_a_player_that_hangs_is_ended_and_the_sentence_is_not_given_to_the_next(self) -> None:
        # Whether it was heard cannot be told: said again it would be heard twice, or hang as long again.
        self.patch(self.serve, 'HANG_S', 0.1)
        self.patch(self.serve, 'player_names', lambda: ['hangs', 'works'])
        self.patch(self.serve, 'is_installed', lambda name: True)
        self.patch(self.serve, 'silent_as', lambda: '')

        def popen(command: list[str], **_: object) -> Player:
            player = self.start(command)
            if player.name == 'works':
                player.end()
            return player

        self.patch(self.serve.subprocess, 'Popen', popen)
        self.voice.claim('reader', False)
        # Left out for good after that, not for a minute: each try of it costs the length of a sentence.
        for wait, tried, state in ((0, ['hangs'], 'failed'), (0, ['works'], 'done'), (600, ['works'], 'done')):
            self.clock.now += wait
            self.started.clear()
            play = self.voice.play(Path('x.wav'), 0.1, 'reader', 'auto', False)
            self.assertTrue(play.done.wait(5), 'the voice is held by a player that hangs')
            self.assertEqual((play.state, [player.name for player in self.started]), (state, tried))
            self.assertEqual(play.code, 'sound-failed' if state == 'failed' else '')
        self.assertFalse(self.voice.is_busy())

    def test_the_only_player_is_tried_again_after_it_hung(self) -> None:
        self.patch(self.serve, 'HANG_S', 0.1)
        self.patch(self.serve, 'is_installed', lambda name: True)
        self.voice.claim('reader', False)
        for _ in range(2):
            play = self.voice.play(Path('x.wav'), 0.1, 'reader', 'auto', False)
            self.assertTrue(play.done.wait(5), 'the voice is held by a player that hangs')
            self.assertEqual(play.state, 'failed')
        self.assertEqual([player.returncode for player in self.started], [-9, -9])


class AnyOrderTest(VoiceCase):
    """
    Three readings claim, play, stop and let go in an order drawn from a seed, while a microphone
    comes and goes. What happens as a player starts is drawn too: a stop is easily lost there.
    One thing happens at a time, so a seed always gives the same steps. After each, the voice is
    compared with `heard` and `sounding`, what it should be doing.
    """

    SEEDS = range(1000)
    STEPS = 25

    def test_the_voice_keeps_its_promises_in_any_order(self) -> None:
        self.patch(self.serve, 'player_command', self.command)
        for seed in self.SEEDS:
            self.random = random.Random(seed)
            self.said: list[str] = []
            self.depth = 0
            self.wrong = ''
            self.is_recording = False
            self.voice = self.serve.Voice(lambda: self.is_recording)
            self.readers = ['a', 'b', 'c']
            self.silenced: set[str] = set()
            self.heard: str | None = None
            self.ignores_mic = False
            self.seen = 0.0
            self.sounding: dict | None = None
            self.sounds: dict[str, dict] = {}
            for _ in range(self.STEPS):
                self.step()
                self.compare()
                if self.wrong != '':
                    self.fail(f'seed {seed}: {self.wrong}, after: {"; ".join(self.said)}')
            for sound in self.sounds.values():
                if 'player' in sound:
                    sound['player'].end()

    def expect(self, found: object, wanted: object, what: str) -> None:
        if found != wanted and self.wrong == '':
            self.wrong = f'{what} is {found}, not {wanted}'

    def compare(self) -> None:
        for sound in self.sounds.values():
            if sound['end'] != '' and 'play' in sound and not sound.get('is_checked'):
                sound['is_checked'] = True
                self.expect(sound['play'].state if sound['play'].done.wait(5) else 'playing on', sound['end'], sound['name'])
        going = [name for name, sound in self.sounds.items() if 'player' in sound and sound['player'].returncode is None]
        self.expect(going, [self.sounding['name']] if self.sounding is not None else [], 'what sounds')

    def silence(self, end: str) -> None:
        if self.sounding is not None:
            self.sounding['end'] = end
            self.sounding = None
            self.seen = self.clock.now

    # The two moments of a start in which something else may happen.

    def command(self, name: str, path: Path, seconds: float) -> list[str]:
        self.meanwhile()
        return [path.name]

    def start(self, command: list[str], **_: object) -> Player:
        self.meanwhile()
        self.sounds[command[0]]['player'] = Player(command)
        return self.sounds[command[0]]['player']

    def meanwhile(self) -> None:
        if self.depth < 2 and self.wrong == '' and self.random.random() < 0.3:
            self.depth += 1
            self.step()
            self.depth -= 1

    def step(self) -> None:
        # Alone, a sound may end and time may pass; as a player starts, neither does.
        does = ['claim', 'claim', 'answer', 'play', 'play', 'play', 'stop', 'release', 'microphone'] + (['end', 'end', 'time'] if self.depth == 0 else [])
        do = self.random.choice(does)
        # The reading heard does as much as the others together.
        owner = self.heard if self.heard is not None and self.random.random() < 0.5 else self.random.choice(self.readers)
        self.said.append(f'{"meanwhile " * self.depth}{owner if do not in ("end", "time", "microphone") else "the"} {do}')
        now = self.clock.now
        if do in ('claim', 'answer'):
            yields, ignores = do == 'answer', self.random.random() < 0.2
            is_other_heard = self.heard not in (None, owner) and (self.sounding is not None or now - self.seen < 15)
            if yields and not ignores and self.is_recording:
                wanted: object = (False, 'mic')
            elif owner in self.silenced:
                wanted = 'refused: mic'
            elif yields and is_other_heard:
                wanted = (False, 'heard')
            else:
                wanted = (True, '')
                if self.heard != owner:
                    self.silence('taken')
                self.heard, self.ignores_mic, self.seen = owner, ignores, now
            self.expect(self.ask(self.voice.claim, owner, yields, ignores), wanted, f'the answer to {owner}')
        elif do == 'play':
            name = f'{owner}-{len(self.said)}'
            wanted = 'refused: mic' if owner in self.silenced else 'refused: not-heard' if self.heard != owner else None
            if wanted is None:
                self.silence('stopped')
                self.sounding = self.sounds[name] = {'name': name, 'owner': owner, 'end': ''}
                self.seen = now
            play = self.ask(self.voice.play, Path(name), 1, owner, 'auto', False)
            if wanted is None and not isinstance(play, str):
                self.sounds[name]['play'] = play
            else:
                self.expect(play, wanted, f'the answer to {owner}')
        elif do in ('stop', 'release'):
            if self.sounding is not None and self.sounding['owner'] == owner:
                self.silence('stopped')
            if do == 'release' and self.heard == owner:
                self.heard = None
            (self.voice.stop if do == 'stop' else self.voice.release)(owner)
        elif do == 'microphone':
            self.is_recording = not self.is_recording
            if self.is_recording and self.heard is not None and not self.ignores_mic:
                self.silenced.add(self.heard)
                # Its session reads on under a new name, or asks again under the old one.
                if self.random.random() < 0.5:
                    self.readers = [f'{name}+' if name == self.heard else name for name in self.readers]
                self.silence('mic')
                self.heard = None
            if self.is_recording:
                self.voice.hush()
        elif do == 'time':
            self.clock.now += self.random.choice([5, 20])
        elif self.sounding is not None:
            player = self.sounding['player']
            self.silence('done')
            player.end()

    def ask(self, route: Any, *given: object) -> Any:
        try:
            return route(*given)
        except self.serve.Refused as err:
            return f'refused: {err.code}'


class KeptTest(unittest.TestCase):
    """What the service keeps, and for how long."""

    def setUp(self) -> None:
        self.serve = the_service()
        self.folder = Path(tempfile.mkdtemp(prefix='readalong-test-'))
        self.addCleanup(shutil.rmtree, self.folder, True)
        self.clock = Clock()
        patched = unittest.mock.patch.object(self.serve, 'time', self.clock)
        patched.start()
        self.addCleanup(patched.stop)
        with unittest.mock.patch.dict(os.environ, {'READALONG_MIC': 'off'}):
            self.service = self.serve.Service(self.folder, self.folder, 'token')

    def test_the_audio_used_longest_ago_is_deleted(self) -> None:
        clips = self.service.clips
        with unittest.mock.patch.object(self.serve, 'MAX_CLIPS', 2):
            first, second = (clips.add((text, 'v', 1.0, ''), silence(10), []) for text in ('One.', 'Two.'))
            self.assertIs(clips.find(('One.', 'v', 1.0, '')), first)
            third = clips.add(('Three.', 'v', 1.0, ''), silence(10), [])
        self.assertEqual({path.name for path in self.folder.iterdir()}, {first.path.name, third.path.name})
        self.assertIsNone(clips.find(('Two.', 'v', 1.0, '')))
        self.assertIsNone(clips.get(second.id))

    def test_a_session_gone_silent_is_no_longer_open(self) -> None:
        self.service.session({'session': 'killed'})
        self.service.session({'session': 'open'})
        for _ in range(4):  # one says every 30 s that it is open, the other nothing more
            self.clock.now += 30
            self.service.session({'session': 'open'})
        self.assertEqual(self.service.open_sessions(), 1)
        self.assertIsNone(self.service.alone_for())
        self.clock.now += 150
        # Counted from when it was given up, 90 s after its last word: the voice exits at 60.
        self.assertEqual(self.service.alone_for(), 60)

    def test_a_session_is_told_how_many_are_open(self) -> None:
        said = lambda session, is_open=True: self.service.session({'session': session, 'open': is_open})
        self.assertEqual(said('a'), {'sessions': 1, 'last': False})
        self.assertEqual(said('b'), {'sessions': 2, 'last': False})
        said('a', False)
        self.assertEqual(said('b'), {'sessions': 1, 'last': False})

    def test_the_session_heard_last_is_the_one_whose_words_sounded_until_ten_minutes_of_silence(self) -> None:
        is_last = lambda session: self.service.session({'session': session})['last']
        made = self.service.clips.add(('Hi.', 'v', 1.0, ''), silence(2000), [])
        played = unittest.mock.Mock(id='1', state='playing', error='')
        with unittest.mock.patch.object(self.service.voice, 'play', return_value=played) as play:
            self.service.play({'clip': made.id, 'owner': 'o', 'session': 'a'})
            self.assertEqual((is_last('a'), is_last('b')), (True, False))
            # Neither a chime, nor a sentence refused or that failed, is words heard.
            with unittest.mock.patch.object(self.serve, 'chime_path', return_value=made.path):
                self.service.play({'sound': 'rise', 'owner': 'o', 'session': 'b', 'overlay': True})
            play.side_effect = self.serve.Refused(409, 'another reading is being heard', 'not-heard')
            with self.assertRaises(self.serve.Refused):
                self.service.play({'clip': made.id, 'owner': 'o', 'session': 'b'})
            play.side_effect, played.state = None, 'failed'
            self.service.play({'clip': made.id, 'owner': 'o', 'session': 'b'})
            self.assertEqual((is_last('a'), is_last('b')), (True, False))
            # Counted from the end of the sentence, which lasts two seconds.
            self.clock.now += 601
            self.assertTrue(is_last('a'))
            self.clock.now += 2
            self.assertFalse(is_last('a'))
            # A session on an earlier version does not say which it is: the voice has passed to it all the same.
            played.state = 'playing'
            self.service.play({'clip': made.id, 'owner': 'o', 'session': 'a'})
            self.service.play({'clip': made.id, 'owner': 'o'})
            self.assertFalse(is_last('a'))

    def test_one_sentence_is_made_at_a_time(self) -> None:
        # The voice's engine uses every core, and espeak-ng cannot read two sentences at once.
        def speak(*_: object) -> tuple[None, int, list[int]]:
            self.assertTrue(self.service.making.locked())
            return None, 24000, []

        self.service.kokoro, self.service.voices = unittest.mock.Mock(), {'v'}
        with unittest.mock.patch.object(self.serve, 'speak', speak), unittest.mock.patch.object(self.serve, 'to_wav', lambda *_: b''):
            self.assertEqual(self.service.synthesize('Hi.', 'v', 1.0), (b'', []))

    def test_health_tells_how_fast_this_computer_makes_speech(self) -> None:
        self.service.kokoro, self.service.voices = unittest.mock.Mock(), {'v'}
        self.service.voice.mic = lambda: None
        self.assertIsNone(self.service.health()['pace'])
        takes, lasts = 0.0, 0

        def speak(*_: object) -> tuple[None, int, list[int]]:
            self.clock.now += takes
            return None, 24000, []

        def make(text: str) -> None:
            self.service.clip({'input': text, 'voice': 'v'})

        with unittest.mock.patch.object(self.serve, 'speak', speak), unittest.mock.patch.object(self.serve, 'to_wav', lambda *_: silence(lasts)):
            takes, lasts = 0.5, 1000
            make('Yes.')
            self.assertIsNone(self.service.health()['pace'], 'a sentence of a second or less was counted')
            takes, lasts = 2.0, 6500
            make('A sentence.')
            self.assertEqual(self.service.health()['pace'], 3.2)
            # Neither one made already, nor one a server of the person's own makes, tells of this computer.
            takes = 0.1
            for _ in range(5):
                make('A sentence.')
            with unittest.mock.patch.object(self.serve, 'from_upstream', return_value=(silence(6500), [])):
                self.service.clip({'input': 'Theirs.', 'voice': 'v', 'upstream': 'http://127.0.0.1:1'})
            self.assertEqual(self.service.paces, [3.25])
            # The middle one of the last twenty: a slow moment does not count for more than it is.
            takes, lasts = 1.0, 2000
            for i in range(20):
                make(f'Sentence {i}.')
            takes = 60.0
            make('While the computer was busy.')
            self.assertEqual((len(self.service.paces), self.service.health()['pace']), (20, 2.0))

    def test_a_sentence_that_cannot_be_made_is_told_and_logged_by_the_kind_of_error_alone(self) -> None:
        self.service.kokoro, self.service.voices = unittest.mock.Mock(), {'v'}
        with (
            unittest.mock.patch.object(self.serve, 'speak', side_effect=ValueError('no phonemes for "Hi."')),
            unittest.mock.patch.object(self.serve, 'log') as log,
            self.assertRaises(self.serve.Refused) as refused,
        ):
            self.service.synthesize('Hi.', 'v', 1.0)
        self.assertEqual((refused.exception.code, str(refused.exception)), ('sentence-failed', 'synthesis failed (ValueError)'))
        log.assert_called_once_with('a sentence could not be made (ValueError)')


class DictationTest(unittest.TestCase):
    """What macOS's dictation announces, and what the voice does about it, on any system."""

    def setUp(self) -> None:
        self.serve = the_service()
        self.voice = self.serve.Voice(lambda: False)  # as CoreAudio says during dictation

    def test_dictation_stops_the_reading_and_holds_automatic_answers_until_it_ends(self) -> None:
        voice = self.voice
        voice.claim('first', False)
        self.assertEqual(voice.claim('second', True), (False, 'heard'))
        voice.heed_dictation('WillStartListening')
        with self.assertRaises(self.serve.Refused):
            voice.claim('first', False)
        # The voice is free, but another session's answer would be read while macOS mutes it.
        self.assertEqual(voice.claim('second', True), (False, 'mic'))
        voice.heed_dictation('StartedListening')
        self.assertEqual(voice.claim('second', True), (False, 'mic'))
        # One that ignores the microphone, and one asked for by hand, are read.
        self.assertEqual(voice.claim('deaf', True, True), (True, ''))
        self.assertEqual(voice.claim('pressed', False), (True, ''))
        voice.release('pressed')
        voice.heed_dictation('StoppedListening')
        self.assertEqual(voice.claim('second', True), (True, ''))

    def test_a_reading_that_ignores_the_microphone_is_read_over_dictation(self) -> None:
        self.voice.claim('deaf', False, True)
        self.voice.heed_dictation('WillStartListening')
        self.assertEqual(self.voice.claim('deaf', False, True), (True, ''))
        self.assertEqual(self.voice.owner, 'deaf')

    def test_leaving_dictation_ends_the_hold_only_once_it_has_listened(self) -> None:
        # In the order macOS 26 announces them: StoppedListening never comes.
        voice = self.voice
        for said in ('WillStartListening', 'DidExitDictationMode'):
            voice.heed_dictation(said)
            self.assertEqual(voice.claim('answer', True), (False, 'mic'), said)
        voice.heed_dictation('StartedListening')
        voice.heed_dictation('DidExitDictationMode')
        self.assertEqual(voice.claim('answer', True), (True, ''))
        # The next dictation starts afresh.
        voice.release('answer')
        for said in ('WillStartListening', 'DidExitDictationMode'):
            voice.heed_dictation(said)
        self.assertEqual(voice.claim('answer', True), (False, 'mic'))

    def test_a_late_end_does_not_end_the_next_dictation(self) -> None:
        voice = self.voice
        for said in ('WillStartListening', 'StartedListening', 'StoppedListening', 'WillStartListening', 'StartedListening'):
            voice.heed_dictation(said)
        voice.heed_dictation('DidExitDictationMode')  # the first one's
        self.assertEqual(voice.claim('answer', True), (False, 'mic'))
        voice.heed_dictation('StoppedListening')
        self.assertEqual(voice.claim('answer', True), (True, ''))

    def test_a_hold_whose_end_is_never_heard_ends_by_itself(self) -> None:
        with unittest.mock.patch.object(self.serve, 'DICTATION_HOLD_S', 0.2):
            self.voice.heed_dictation('WillStartListening')
        self.assertEqual(self.voice.claim('answer', True), (False, 'mic'))
        time.sleep(0.3)
        self.assertEqual(self.voice.claim('answer', True), (True, ''))

    def test_a_run_loop_with_nothing_to_listen_to_does_not_spin(self) -> None:
        dictation = object.__new__(self.serve.MacDictation)  # without CoreFoundation, so on any system
        ends = [3, 3, 1]  # timed out, as when nothing is announced; then finished
        dictation._slice = lambda: ends.pop(0)
        dictation.listen(threading.Event())
        self.assertEqual(ends, [])
        # Told to stop, it does.
        stopped = threading.Event()
        dictation._slice = lambda: stopped.set() or 3
        dictation.listen(stopped)

    def test_a_mac_whose_dictation_cannot_be_listened_for_still_reads(self) -> None:
        broken = unittest.mock.Mock(side_effect=OSError('no CoreFoundation'))
        with unittest.mock.patch.object(self.serve, 'MacDictation', broken), unittest.mock.patch.object(sys, 'platform', 'darwin'):
            with unittest.mock.patch.dict(os.environ, {'READALONG_MIC': 'off'}):
                self.serve.listen_for_dictation(self.voice.heed_dictation, threading.Event())
            broken.assert_not_called()
            with unittest.mock.patch.dict(os.environ, {'READALONG_MIC': 'file:none'}):
                self.serve.listen_for_dictation(self.voice.heed_dictation, threading.Event())
            broken.assert_called_once()


class ProbeTest(unittest.TestCase):
    def test_a_refusal_whose_body_never_arrives_counts_as_no_answer(self) -> None:
        sys.path.insert(0, str(HERE))
        try:
            import serve
        finally:
            sys.path.pop(0)
        with socket.create_server(('127.0.0.1', 0)) as listener:
            done = threading.Event()

            def answer_the_head_only() -> None:
                connection, _ = listener.accept()
                with connection:
                    connection.recv(1 << 16)
                    connection.sendall(b'HTTP/1.1 503 Service Unavailable\r\nContent-Length: 9\r\n\r\n')
                    done.wait(5)

            threading.Thread(target=answer_the_head_only, daemon=True).start()
            try:
                self.assertIsNone(serve.probe(f'http://127.0.0.1:{listener.getsockname()[1]}', 0.2))
            finally:
                done.set()


    def test_this_computer_is_asked_directly_whatever_the_proxy(self) -> None:
        sys.path.insert(0, str(HERE))
        try:
            import install
            import serve
        finally:
            sys.path.pop(0)

        class Voice(BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                self.reply(200)

            def do_POST(self) -> None:
                self.rfile.read(int(self.headers['Content-Length']))
                self.reply(200)

            def reply(self, status: int) -> None:
                said = json.dumps({'service': 'readalong'}).encode()
                self.send_response(status)
                self.send_header('Content-Length', str(len(said)))
                self.end_headers()
                self.wfile.write(said)

            def log_message(self, format: str, *args: object) -> None:
                pass

        class Proxy(Voice):
            def reply(self, status: int) -> None:
                super().reply(403)

        servers = [ThreadingHTTPServer(('127.0.0.1', 0), kind) for kind in (Voice, Proxy)]
        for server in servers:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            self.addCleanup(server.server_close)
            self.addCleanup(server.shutdown)
        voice, proxy = (server.server_address[1] for server in servers)
        without = {name: '' for name in ('NO_PROXY', 'no_proxy')}
        with unittest.mock.patch.dict(os.environ, {**without, 'http_proxy': f'http://127.0.0.1:{proxy}', 'HTTP_PROXY': f'http://127.0.0.1:{proxy}'}):
            self.assertEqual(serve.probe(f'http://127.0.0.1:{voice}'), (200, {'service': 'readalong'}))
            self.assertEqual(serve.probe(f'http://localhost:{voice}'), (200, {'service': 'readalong'}))
            self.assertEqual(install.call(voice, 'token', '/v1/clips', {}), {'service': 'readalong'})


class InstallLockTest(unittest.TestCase):
    def setUp(self) -> None:
        sys.path.insert(0, str(HERE))
        try:
            import install
        finally:
            sys.path.pop(0)
        self.install = install
        self.home = Path(tempfile.mkdtemp(prefix='readalong-lock-'))

    def tearDown(self) -> None:
        shutil.rmtree(self.home, ignore_errors=True)

    def test_one_install_at_a_time(self) -> None:
        first, second = self.install.Lock(self.home), self.install.Lock(self.home)
        self.assertTrue(first.take())
        self.assertFalse(second.take())
        first.release()
        self.assertTrue(second.take())
        second.release()

    def test_a_lock_left_by_a_killed_install_is_taken_over(self) -> None:
        dead = subprocess.Popen([sys.executable, '-c', 'pass'])
        dead.wait()
        (self.home / '.installing').write_text(str(dead.pid))
        lock = self.install.Lock(self.home)
        self.assertTrue(lock.take())
        lock.release()

    def test_this_process_is_alive(self) -> None:
        self.assertTrue(self.install.is_alive(os.getpid()))


class PlayerTest(unittest.TestCase):
    def test_each_system_has_its_own_player(self) -> None:
        sys.path.insert(0, str(HERE))
        try:
            import serve
        finally:
            sys.path.pop(0)
        # CI sets READALONG_PLAYER=null for its silent runners; this test is about the system's own.
        with unittest.mock.patch.dict(os.environ, {'READALONG_PLAYER': ''}):
            names = serve.player_names()
        if os.name == 'nt':
            self.assertEqual(names, ['winsound'])
            self.assertIsNotNone(serve.player_command('winsound', Path('x.wav'), 1))
        elif sys.platform == 'darwin':
            self.assertEqual(names[0], 'afplay')
            self.assertIsNotNone(serve.player_command('afplay', Path('x.wav'), 1))
        else:
            self.assertEqual(names[:4], ['pw-play', 'paplay', 'aplay', 'ffplay'])
        self.assertIsNone(serve.player_command('no-such-player', Path('x.wav'), 1))

    @unittest.skipIf(os.name == 'nt' or sys.platform == 'darwin', "this system's own player is always there")
    def test_a_player_that_fails_gives_its_own_reason_every_time(self) -> None:
        sys.path.insert(0, str(HERE))
        try:
            import serve
        finally:
            sys.path.pop(0)
        voice = serve.Voice()
        has_aplay_alone = lambda name: '/usr/bin/aplay' if name == 'aplay' else None
        with (
            unittest.mock.patch.object(serve, 'player_names', return_value=['pw-play', 'aplay']),
            unittest.mock.patch.object(serve.shutil, 'which', side_effect=has_aplay_alone),
        ):
            self.assertEqual(voice._candidates('auto'), ['pw-play', 'aplay'])
            # The only player here has just failed: it is asked again, rather than said not to be there.
            voice.broken['aplay'] = time.monotonic()
            self.assertEqual(voice._candidates('auto'), ['pw-play', 'aplay'])

    @unittest.skipIf(os.name == 'nt' or sys.platform == 'darwin', "this system's own player is always there")
    def test_a_sound_that_is_not_heard_says_which_problem_it_is(self) -> None:
        sys.path.insert(0, str(HERE))
        try:
            import serve
        finally:
            sys.path.pop(0)

        def problem(players: list[str], has_output: bool = True, player: str = 'false') -> tuple[str, str]:
            with (
                unittest.mock.patch.dict(os.environ, {'READALONG_PLAYER': ''}),
                unittest.mock.patch.object(serve, 'is_wsl', return_value=False),
                unittest.mock.patch.object(serve, 'has_sound_output', return_value=has_output),
                unittest.mock.patch.object(serve.shutil, 'which', side_effect=lambda name: f'/bin/{player}' if name in players else None),
            ):
                play = serve.Voice().play(Path('x.wav'), 1, 'someone', 'auto', True)
                play.done.wait(5)
            return play.state, play.code

        self.assertEqual(problem([]), ('failed', 'no-player'))
        self.assertEqual(problem(['aplay']), ('failed', 'sound-failed'))
        self.assertEqual(problem(['aplay'], has_output=False), ('failed', 'no-output'))
        self.assertEqual(problem(['aplay'], player='true'), ('done', ''))

    def test_a_program_that_hangs_is_ended(self) -> None:
        serve = the_service()
        voice = serve.Voice()
        hangs = [sys.executable, '-c', 'import time; time.sleep(60)']
        with unittest.mock.patch.object(serve, 'player_command', return_value=hangs), unittest.mock.patch.object(serve, 'HANG_S', 0.5):
            play = voice.play(Path('x.wav'), 0.5, 'someone', 'auto', True)
            self.addCleanup(play.proc.kill)
            self.assertTrue(play.done.wait(10), 'the voice is held by a player that hangs')
        self.assertEqual(play.state, 'failed')
        self.assertNotEqual(play.proc.wait(5), 0)


@unittest.skipIf(os.name == 'nt' or sys.platform == 'darwin', 'these systems always have a player and a sound output')
class SoundTest(unittest.TestCase):
    """Whether a computer can be heard, told before 400 MB are downloaded to it."""

    def setUp(self) -> None:
        sys.path.insert(0, str(HERE))
        try:
            import serve
        finally:
            sys.path.pop(0)
        self.serve = serve

    def why(self, players: list[str], has_output: bool = True, is_wsl: bool = False) -> str:
        with (
            unittest.mock.patch.dict(os.environ, {'READALONG_PLAYER': ''}),
            unittest.mock.patch.object(self.serve.shutil, 'which', side_effect=lambda name: name if name in players else None),
            unittest.mock.patch.object(self.serve, 'has_sound_output', return_value=has_output),
            unittest.mock.patch.object(self.serve, 'is_wsl', return_value=is_wsl),
        ):
            return self.serve.why_silent()

    def test_a_player_and_an_output_are_heard(self) -> None:
        self.assertEqual(self.why(['aplay']), '')
        # Under WSL, Windows itself plays the sound, whatever Linux has.
        self.assertEqual(self.why(['powershell.exe'], has_output=False, is_wsl=True), '')
        # A container on Windows has WSL's kernel, but not Windows' programs.
        self.assertIn('no sound output', self.why(['aplay'], has_output=False, is_wsl=True))

    def test_no_player_or_no_output_says_which(self) -> None:
        self.assertIn('no audio player was found; install', self.why([]))
        self.assertIn('no sound output', self.why(['aplay'], has_output=False))

    @unittest.skipIf(os.name == 'nt', 'asked on Linux only')
    def test_a_sound_server_is_an_output(self) -> None:
        folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, folder, True)
        with (
            unittest.mock.patch.dict(os.environ, {'XDG_RUNTIME_DIR': str(folder), 'PULSE_SERVER': '', 'PIPEWIRE_REMOTE': ''}),
            unittest.mock.patch.object(self.serve.os, 'getuid', return_value=2**31 - 2),
            unittest.mock.patch.object(self.serve.Path, 'glob', return_value=iter(())),
        ):
            if not os.path.exists('/run/pulse/native'):
                self.assertFalse(self.serve.has_sound_output())
            (folder / 'pipewire-0').touch()
            self.assertTrue(self.serve.has_sound_output())
            (folder / 'pipewire-0').unlink()
            for name, socket in (('PULSE_RUNTIME_PATH', 'native'), ('PIPEWIRE_RUNTIME_DIR', 'pipewire-0')):
                elsewhere = folder / name
                elsewhere.mkdir()
                (elsewhere / socket).touch()
                with unittest.mock.patch.dict(os.environ, {name: str(elsewhere)}):
                    self.assertTrue(self.serve.has_sound_output(), name)

    @unittest.skipIf(os.name == 'nt', 'Linux names a folder by the user number')
    def test_a_session_that_does_not_name_its_folder_has_the_users(self) -> None:
        with unittest.mock.patch.dict(os.environ, {'XDG_RUNTIME_DIR': ''}):
            self.assertEqual(self.serve.runtime_dir(), f'/run/user/{os.getuid()}')


class PrivacyTest(unittest.TestCase):
    def test_the_engine_is_told_to_send_nothing_and_what_it_kept_is_removed(self) -> None:
        sys.path.insert(0, str(HERE))
        try:
            import serve
        finally:
            sys.path.pop(0)
        data = Path(tempfile.mkdtemp(prefix='readalong-privacy-'))
        self.addCleanup(shutil.rmtree, data, True)
        kept = data / '.cache' / 'Microsoft'
        kept.mkdir(parents=True)
        (kept / 'deviceid').write_text('a device id')
        self.addCleanup(os.chdir, os.getcwd())
        with unittest.mock.patch.dict(os.environ), socket.create_server(('127.0.0.1', 0)) as taken:
            os.environ.pop('ORT_DISABLE_TELEMETRY', None)
            # The port is taken, so it stops there, before the engine is loaded.
            args = unittest.mock.Mock(data=data, port=taken.getsockname()[1])
            self.assertEqual(serve.run(args), serve.EXIT_PORT_TAKEN)
            self.assertEqual(os.environ.get('ORT_DISABLE_TELEMETRY'), '1')
        if os.name != 'nt':
            self.assertFalse(kept.exists())


class EspeakDataTest(unittest.TestCase):
    def test_a_folder_named_with_an_accent_is_given_from_where_the_service_runs(self) -> None:
        sys.path.insert(0, str(HERE))
        try:
            import serve
        finally:
            sys.path.pop(0)
        api = type('EspeakAPI', (), {'_data_path_argument': staticmethod(lambda path, *_: str(path).encode())})
        modules = {name: unittest.mock.Mock(EspeakAPI=api) for name in ('phonemizer', 'phonemizer.backend', 'phonemizer.backend.espeak', 'phonemizer.backend.espeak.api')}
        home = Path(tempfile.mkdtemp()).resolve() / 'Lucía Gómez' / 'readalong'
        self.addCleanup(shutil.rmtree, home.parent.parent, True)
        data = home / 'site-packages' / 'espeak-ng-data'
        data.mkdir(parents=True)
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(home)
        with unittest.mock.patch.dict(sys.modules, modules):
            serve.lend_espeak_its_data()
        self.assertEqual(api._data_path_argument(data, (1, 52)), os.path.join('site-packages', 'espeak-ng-data').encode())
        # A path any program can read is given as it is.
        self.assertEqual(api._data_path_argument('/plain/espeak-ng-data', (1, 52)), b'/plain/espeak-ng-data')



class InstallerTest(unittest.TestCase):
    def setUp(self) -> None:
        sys.path.insert(0, str(HERE))
        try:
            import install
        finally:
            sys.path.pop(0)
        self.install = install
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        # Never this computer's own earlier install: an install takes it over, an uninstall removes it.
        self.former = self.tmp / 'former' / 'readalong'
        patched = unittest.mock.patch.object(install, 'former_home', return_value=self.former)
        patched.start()
        self.addCleanup(patched.stop)

    def test_a_lock_taken_over_is_left_to_its_new_holder(self) -> None:
        lock = self.install.Lock(self.tmp)
        self.assertTrue(lock.take())
        self.assertFalse(self.install.Lock(self.tmp).take())
        # Another run took it over as stale; this run's release leaves it be.
        lock.path.write_text('999999999')
        lock.release()
        self.assertTrue(lock.path.exists())

    def test_a_lock_held_is_touched_while_its_holder_works(self) -> None:
        lock = self.install.Lock(self.tmp)
        self.assertTrue(lock.take())
        old = time.time() - 3600
        os.utime(lock.path, (old, old))
        lock.touch()
        self.assertGreater(lock.path.stat().st_mtime, old + 3000)
        lock.release()
        self.assertFalse(lock.path.exists())

    def test_uninstall_leaves_a_folder_readalong_did_not_make(self) -> None:
        other = self.tmp / 'tools'
        other.mkdir()
        (other / 'notes.txt').write_text('mine')
        args = unittest.mock.Mock(home=other, port=1, plugin=False)
        self.install.uninstall(args, self.install.Out(is_json=True))
        self.assertTrue((other / 'notes.txt').exists())
        ours = self.tmp / 'readalong'
        ours.mkdir()
        self.install.uninstall(unittest.mock.Mock(home=ours, port=1, plugin=False), self.install.Out(is_json=True))
        self.assertFalse(ours.exists())

    def test_the_voice_lives_in_the_plugins_data_folder(self) -> None:
        claude = self.tmp / 'claude'
        with unittest.mock.patch.dict(os.environ, {'CLAUDE_CONFIG_DIR': str(claude)}):
            os.environ.pop('READALONG_HOME', None)
            self.assertEqual(self.install.default_home(), claude / 'plugins' / 'data' / 'readalong-readalong')
            os.environ['READALONG_HOME'] = str(self.tmp / 'elsewhere')
            self.assertEqual(self.install.default_home(), self.tmp / 'elsewhere')

    def test_an_update_brings_the_chimes_and_removes_the_one_there_was(self) -> None:
        home = self.tmp / 'voice'
        home.mkdir()
        (home / 'chime.wav').write_bytes(b'the former chime')
        self.install.copy_files(home, self.install.CODE)
        self.assertFalse((home / 'chime.wav').exists())
        self.assertEqual(sorted(path.name for path in (home / 'chimes').iterdir()), ['chord.wav', 'down.wav', 'ripple.wav', 'rise.wav'])

    def test_a_download_whose_connection_closes_early_goes_on_from_there(self) -> None:
        model = os.urandom(5 << 18)
        asked: list[str] = []

        class Site(BaseHTTPRequestHandler):
            """Sends a third of the file each time, then closes, as a line that drops does."""

            def do_GET(self) -> None:
                wanted = self.headers.get('Range', 'bytes=0-')
                asked.append(wanted)
                start = int(wanted.removeprefix('bytes=').rstrip('-'))
                self.send_response(206 if start else 200)
                self.send_header('Content-Length', str(len(model) - start))
                self.end_headers()
                self.wfile.write(model[start : start + len(model) // 3 + 1])
                self.close_connection = True

            def log_message(self, format: str, *args: object) -> None:
                pass

        site = ThreadingHTTPServer(('127.0.0.1', 0), Site)
        threading.Thread(target=site.serve_forever, daemon=True).start()
        self.addCleanup(site.server_close)
        self.addCleanup(site.shutdown)
        with (
            unittest.mock.patch.object(self.install, 'MODEL_SHA256', hashlib.sha256(model).hexdigest()),
            unittest.mock.patch.object(self.install, 'MODEL_BYTES', len(model)),
            unittest.mock.patch.object(self.install.time, 'sleep'),
            unittest.mock.patch.dict(os.environ, {'READALONG_MODEL_URL': f'http://127.0.0.1:{site.server_address[1]}/model'}),
        ):
            self.install.get_model(self.tmp, self.install.Out(is_json=True))
        # It is one file, the words' times added to it, and nothing else of its size is left.
        self.assertEqual((self.tmp / self.install.TIMED_FILE).read_bytes(), model + the_service().with_durations())
        self.assertEqual([path.name for path in self.tmp.glob('kokoro*')], [self.install.TIMED_FILE])
        third = len(model) // 3 + 1
        self.assertEqual(asked, ['bytes=0-', f'bytes={third}-', f'bytes={2 * third}-'])

    def test_a_download_that_never_comes_right_stops(self) -> None:
        """Whatever a server does wrong, the install gives up rather than fetch 325 MB again and again."""
        model = os.urandom(3 << 18)
        wrong = os.urandom(len(model))

        def answer(site: BaseHTTPRequestHandler, status: int, body: bytes, headers: dict[str, str]) -> None:
            site.send_response(status)
            for name, value in headers.items():
                site.send_header(name, value)
            site.end_headers()
            site.wfile.write(body)
            site.close_connection = True

        def another_file_on_a_line_that_drops(site: BaseHTTPRequestHandler, start: int) -> None:
            end = len(wrong) if start else len(wrong) // 2
            answer(site, 206 if start else 200, wrong[start:end], {'Content-Length': str(len(wrong) - start)})

        def no_ranges(site: BaseHTTPRequestHandler, start: int) -> None:
            answer(site, 416, b'', {}) if start else answer(site, 200, model[: 1 << 18], {'Content-Length': str(len(model))})

        def less_than_asked(site: BaseHTTPRequestHandler, start: int) -> None:
            part = model[start : start + 1000]
            answer(site, 206 if start else 200, part, {'Content-Length': str(len(part))})

        def chunks_cut_short(site: BaseHTTPRequestHandler, start: int) -> None:
            answer(site, 200, b'fffff\r\n' + model[:1000], {'Transfer-Encoding': 'chunked'})

        def no_length(site: BaseHTTPRequestHandler, start: int) -> None:
            answer(site, 200, model[:1000], {})

        for misbehave in (another_file_on_a_line_that_drops, no_ranges, less_than_asked, chunks_cut_short, no_length):
            asked: list[int] = []

            class Site(BaseHTTPRequestHandler):
                protocol_version = 'HTTP/1.1'

                def do_GET(self) -> None:
                    asked.append(int(self.headers.get('Range', 'bytes=0-').removeprefix('bytes=').rstrip('-')))
                    if len(asked) > 20:
                        return self.send_error(500)
                    misbehave(self, asked[-1])

                def log_message(self, format: str, *args: object) -> None:
                    pass

            site = ThreadingHTTPServer(('127.0.0.1', 0), Site)
            threading.Thread(target=site.serve_forever, daemon=True).start()
            home = self.tmp / misbehave.__name__
            home.mkdir()
            with (
                self.subTest(misbehave.__name__),
                unittest.mock.patch.object(self.install, 'MODEL_SHA256', hashlib.sha256(model).hexdigest()),
                unittest.mock.patch.object(self.install, 'MODEL_BYTES', len(model)),
                unittest.mock.patch.object(self.install.time, 'sleep'),
                unittest.mock.patch.dict(os.environ, {'READALONG_MODEL_URL': f'http://127.0.0.1:{site.server_address[1]}/model'}),
            ):
                with self.assertRaises(self.install.Stop) as stopped:
                    self.install.get_model(home, self.install.Out(is_json=True))
                self.assertLessEqual(len(asked), 8)
                # Going on from what arrived is said only when something is there to go on from.
                kept = (home / f'{self.install.MODEL_FILE}.part').exists()
                self.assertEqual('goes on from' in str(stopped.exception), kept)
            site.shutdown()
            site.server_close()

    def test_a_computer_that_cannot_be_heard_stops_the_install_before_it_downloads(self) -> None:
        silent = unittest.mock.Mock(returncode=1, stderr='this computer has no sound output', stdout='no-output\n')
        with unittest.mock.patch.object(self.install, 'run_quiet', return_value=silent):
            with self.assertRaisesRegex(self.install.Stop, 'no sound output.*--no-sound'):
                self.install.check_sound(False, self.install.Out(is_json=False))
            # The plugin has a button to go on, which it shows by this code.
            out = self.install.Out(is_json=True)
            with self.assertRaises(self.install.Stop) as stopped:
                self.install.check_sound(False, out)
            self.assertEqual((str(stopped.exception), stopped.exception.code), ('this computer has no sound output', 'no-output'))
            # Asked for all the same, it goes on, and says so.
            self.install.check_sound(True, out)
            self.assertEqual(out.warnings, 1)
        with unittest.mock.patch.object(self.install, 'run_quiet', return_value=unittest.mock.Mock(returncode=0, stderr='')):
            self.install.check_sound(False, out)

    def test_a_release_with_the_same_packages_needs_no_uv(self) -> None:
        home = self.tmp / 'voice'
        (home / 'server').mkdir(parents=True)
        for src, dst in self.install.PACKAGES:
            text = (self.install.ROOT / src).read_bytes()
            (home / dst).write_bytes(text.replace(f'version = "{self.install.service_version()}"'.encode(), b'version = "0.2.3"'))
        names = [dst for _, dst in self.install.PACKAGES]
        wanted = self.install.packages_stamp(self.install.ROOT, [src for src, _ in self.install.PACKAGES])
        # As 0.2.3 wrote it, readalong's own version counted.
        former = self.install.packages_stamp(home, names, with_version=True)
        self.assertNotEqual(former, wanted)
        self.assertEqual(self.install.packages_held(home, {'packages': former}), wanted)
        self.assertEqual(self.install.packages_held(home, {'packages': wanted}), wanted)
        # An update cut short after it copied the files: its stamp is of other packages.
        self.assertEqual(self.install.packages_held(home, {'packages': 'another'}), '')
        # Other packages are other packages.
        with open(home / 'server' / 'uv.lock', 'a') as lock:
            lock.write('another')
        self.assertNotEqual(self.install.packages_held(home, {}), wanted)

    def test_an_earlier_install_gives_its_model_and_goes_with_an_uninstall(self) -> None:
        (self.former / 'server').mkdir(parents=True)
        (self.former / 'server' / 'serve.py').write_text('')
        (self.former / self.install.MODEL_FILE).write_bytes(b'the model')
        home = self.tmp / 'plugins' / 'data' / 'readalong-readalong'
        home.mkdir(parents=True)
        self.assertEqual(self.install.former_install(home), self.former)
        self.assertIsNone(self.install.former_install(self.former))
        checksum = hashlib.sha256(b'the model').hexdigest()
        with unittest.mock.patch.object(self.install, 'MODEL_SHA256', checksum), unittest.mock.patch.object(self.install, 'MODEL_BYTES', 9):
            self.install.get_model(home, self.install.Out(is_json=True))
        self.assertEqual((home / self.install.TIMED_FILE).read_bytes(), b'the model' + the_service().with_durations())
        self.install.uninstall(unittest.mock.Mock(home=home, port=1, plugin=False), self.install.Out(is_json=True))
        self.assertFalse(home.exists())
        self.assertFalse(self.former.exists())


class KeptModelTest(unittest.TestCase):
    """The one file of the model an install keeps, whatever it finds there."""

    def setUp(self) -> None:
        sys.path.insert(0, str(HERE))
        try:
            import install
        finally:
            sys.path.pop(0)
        self.install = install
        self.home = Path(tempfile.mkdtemp(prefix='readalong-test-'))
        self.addCleanup(shutil.rmtree, self.home, True)
        self.model = os.urandom(3 << 20)
        self.whole = self.model + the_service().with_durations()
        self.timed = self.home / install.TIMED_FILE
        self.asked: list[str] = []
        for name, value in (
            ('MODEL_SHA256', hashlib.sha256(self.model).hexdigest()),
            ('MODEL_BYTES', len(self.model)),
            ('former_home', lambda: self.home / 'former'),
            ('fetch', self.fetch),
        ):
            patched = unittest.mock.patch.object(install, name, value)
            patched.start()
            self.addCleanup(patched.stop)

    def fetch(self, url: str, part: Path, out: object) -> None:
        """The download, which goes on from what is there, and asks for nothing where all of it is."""
        have = part.stat().st_size if part.exists() else 0
        self.asked.append(f'from {have}')
        with open(part, 'ab') as dst:
            dst.write(self.model[have:])

    def get(self) -> None:
        self.install.get_model(self.home, self.install.Out(is_json=True))
        self.assertEqual(self.timed.read_bytes(), self.whole)
        # Nothing else of the model is left, but what 0.4.0 kept beside it, which the voice deletes once it has loaded.
        self.assertLessEqual({path.name for path in self.home.glob('kokoro*')}, {self.timed.name, self.install.MODEL_FILE})

    def test_what_is_there_is_not_downloaded_again(self) -> None:
        plain = self.home / self.install.MODEL_FILE
        for what, files in {
            'the timed file alone': {self.timed: self.whole},
            'both, as 0.4.0 left them': {self.timed: self.whole, plain: self.model},
            'the download alone': {plain: self.model},
            'a damaged copy beside the download': {self.timed: b'x' + self.whole[1:], plain: self.model},
            'a timed file cut within what was added': {self.timed: self.whole[:-5]},
        }.items():
            with self.subTest(what):
                for path in self.home.glob('kokoro*'):
                    path.unlink()
                for path, content in files.items():
                    path.write_bytes(content)
                self.get()
                self.assertEqual(self.asked, [])

    def test_a_damaged_file_is_downloaded_again(self) -> None:
        for damaged in (b'x' + self.whole[1:], self.whole[:1000], b''):
            self.asked.clear()
            self.timed.write_bytes(damaged)
            self.get()
            self.assertEqual(self.asked, ['from 0'])

    def test_an_install_cut_short_goes_on_from_what_it_had(self) -> None:
        part = self.home / f'{self.install.MODEL_FILE}.part'
        # Within the download, as it ended, and as the words' times were added.
        for length in (1000, len(self.model), len(self.model) + 40):
            self.timed.unlink(missing_ok=True)
            part.write_bytes(self.whole[:length])
            self.asked.clear()
            self.get()
            self.assertEqual(self.asked, [f'from {length}'])

    def test_a_full_disk_stops_the_install_with_a_reason_and_keeps_what_came(self) -> None:
        with unittest.mock.patch.object(self.install.os, 'fsync', side_effect=OSError(28, 'No space left on device')):
            with self.assertRaisesRegex(self.install.Stop, 'could not be saved'):
                self.install.get_model(self.home, self.install.Out(is_json=True))
        self.assertFalse(self.timed.exists())
        self.asked.clear()
        self.get()
        self.assertEqual(self.asked, [f'from {len(self.whole)}'])

    def test_an_install_that_holds_the_timed_file_alone_has_the_model(self) -> None:
        self.assertFalse(self.install.has_model(self.home))
        self.timed.write_bytes(self.whole)
        self.assertTrue(self.install.has_model(self.home))


class UninstalledTest(unittest.TestCase):
    """The voice in the plugin's data folder, laid out as Claude Code does, when the plugin is removed under it."""

    def setUp(self) -> None:
        self.root = Path(tempfile.mkdtemp(prefix='readalong-test-'))
        self.addCleanup(shutil.rmtree, self.root, True)
        self.data = self.root / 'plugins' / 'data' / 'readalong-readalong'
        self.data.mkdir(parents=True)
        shutil.copytree(CHIMES, self.data / 'chimes')
        (self.data / 'ready.json').write_text('{}')
        self.list_plugins({'readalong@readalong': [{'scope': 'user'}], 'other@market': [{'scope': 'user'}]})
        self.port = free_port()
        self.env = {**os.environ, 'READALONG_PLAYER': 'null', 'READALONG_MIC': f'file:{self.root / "mic-on"}'}
        self.env.pop('READALONG_TOKEN', None)
        self.addCleanup(self.serve, 'stop')
        started = self.serve('start')
        self.assertEqual(started.returncode, 0, started.stderr)

    def serve(self, command: str) -> subprocess.CompletedProcess[str]:
        argv = [sys.executable, '-I', str(SERVE), command, '--data', str(self.data), '--port', str(self.port)]
        return subprocess.run(argv, capture_output=True, text=True, env=self.env, timeout=90, check=False)

    def list_plugins(self, plugins: dict) -> None:
        (self.root / 'plugins' / 'installed_plugins.json').write_text(json.dumps({'version': 2, 'plugins': plugins}))

    def is_up(self) -> bool:
        try:
            with urllib.request.urlopen(f'http://127.0.0.1:{self.port}/health', timeout=2):
                return True
        except urllib.error.HTTPError:
            return True
        except OSError:
            return False

    def within(self, seconds: float, is_so) -> bool:
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            if is_so():
                return True
            time.sleep(0.2)
        return is_so()

    def test_it_runs_on_while_the_plugin_is_installed(self) -> None:
        time.sleep(7)  # longer than the service waits between two looks
        self.assertTrue(self.is_up())

    def test_a_plugin_removed_with_its_data_kept_stops_the_voice_and_leaves_the_folder(self) -> None:
        self.list_plugins({'other@market': [{'scope': 'user'}]})
        self.assertTrue(self.within(20, lambda: not self.is_up()), 'the voice runs on')
        time.sleep(4)  # what a removal would take, were one started
        self.assertTrue((self.data / 'ready.json').exists())

    def test_a_removal_that_left_part_of_the_folder_is_finished(self) -> None:
        # As Claude Code leaves it where a file was in use: the plugin off its list, some of the folder gone.
        (self.data / 'chimes' / 'chord.wav').unlink()
        self.list_plugins({})
        self.assertTrue(self.within(20, lambda: not self.is_up()), 'the voice runs on')
        is_gone = self.within(40, lambda: not self.data.exists())
        left = sorted(str(path.relative_to(self.data)) for path in self.data.rglob('*')) if self.data.exists() else []
        self.assertTrue(is_gone, f'the folder is still there, holding {left}')

    @unittest.skipIf(os.name == 'nt', 'Windows does not remove a folder whose files are in use')
    def test_a_folder_removed_stops_the_voice(self) -> None:
        shutil.rmtree(self.data)
        self.assertTrue(self.within(20, lambda: not self.is_up()), 'the voice runs on')


class SessionsTest(unittest.TestCase):
    """The voice lives as long as the Claude Code sessions that use it, and a little longer."""

    def setUp(self) -> None:
        self.data = Path(tempfile.mkdtemp(prefix='readalong-test-'))
        self.addCleanup(shutil.rmtree, self.data, True)
        shutil.copytree(CHIMES, self.data / 'chimes')
        self.port = free_port()
        self.env = {**os.environ, 'READALONG_PLAYER': 'null', 'READALONG_SESSION_GRACE_S': '2', 'READALONG_MIC': f'file:{self.data / "mic-on"}'}
        self.env.pop('READALONG_TOKEN', None)
        self.addCleanup(self.serve, 'stop')
        started = self.serve('start')
        self.assertEqual(started.returncode, 0, started.stderr)
        self.token = (self.data / 'token').read_text().strip()

    def serve(self, command: str) -> subprocess.CompletedProcess[str]:
        argv = [sys.executable, '-I', str(SERVE), command, '--data', str(self.data), '--port', str(self.port)]
        return subprocess.run(argv, capture_output=True, text=True, env=self.env, timeout=90, check=False)

    def say(self, session: str, is_open: bool) -> dict:
        request = urllib.request.Request(
            f'http://127.0.0.1:{self.port}/v1/session',
            data=json.dumps({'session': session, 'open': is_open}).encode(),
            headers={'Content-Type': 'application/json', 'X-Readalong-Token': self.token},
        )
        with urllib.request.urlopen(request, timeout=5) as response:
            return json.loads(response.read())

    def health(self) -> dict | None:
        try:
            with urllib.request.urlopen(f'http://127.0.0.1:{self.port}/health', timeout=2) as response:
                return json.loads(response.read())
        except OSError:
            return None

    def test_it_stops_once_the_last_session_has_closed(self) -> None:
        self.assertEqual(self.say('one', True)['sessions'], 1)
        self.assertEqual(self.say('two', True)['sessions'], 2)
        self.say('one', False)
        time.sleep(8)  # past the grace, and a look of the service's
        self.assertEqual((self.health() or {}).get('sessions'), 1, 'a session is still open')
        self.say('two', False)
        deadline = time.monotonic() + 20
        while self.health() is not None and time.monotonic() < deadline:
            time.sleep(0.2)
        self.assertIsNone(self.health(), 'the voice runs on with no session open')
        self.assertIn('no Claude Code session is open', (self.data / 'server.log').read_text())

    def test_started_with_no_session_it_waits_for_one(self) -> None:
        # As the installer starts it, to test it: no session has opened yet, so none has closed.
        time.sleep(8)
        self.assertIsNotNone(self.health())



class LifecycleTest(unittest.TestCase):
    """When the voice starts and when it stops: an install under way, work in progress, a client gone."""

    def setUp(self) -> None:
        self.data = Path(tempfile.mkdtemp(prefix='readalong-test-'))
        self.addCleanup(shutil.rmtree, self.data, True)
        shutil.copytree(CHIMES, self.data / 'chimes')
        self.port = free_port()
        self.env = {**os.environ, 'READALONG_PLAYER': 'null', 'READALONG_MIC': f'file:{self.data / "mic-on"}'}
        self.env.pop('READALONG_TOKEN', None)
        self.addCleanup(self.serve, 'stop')
        self.upstream = ThreadingHTTPServer(('127.0.0.1', 0), Upstream)
        self.upstream.daemon_threads = True
        threading.Thread(target=self.upstream.serve_forever, daemon=True).start()
        self.addCleanup(self.upstream.shutdown)

    def serve(self, command: str, *more: str, env: dict | None = None) -> subprocess.CompletedProcess[str]:
        argv = [sys.executable, '-I', str(SERVE), command, '--data', str(self.data), '--port', str(self.port), *more]
        return subprocess.run(argv, capture_output=True, text=True, env=env or self.env, timeout=90, check=False)

    def health(self) -> dict | None:
        try:
            with urllib.request.urlopen(f'http://127.0.0.1:{self.port}/health', timeout=2) as response:
                return json.loads(response.read())
        except OSError:
            return None

    def ask(self, route: str, body: dict) -> tuple[int, dict]:
        token = (self.data / 'token').read_text().strip()
        request = urllib.request.Request(
            f'http://127.0.0.1:{self.port}{route}',
            data=json.dumps(body).encode(),
            headers={'Content-Type': 'application/json', 'X-Readalong-Token': token},
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as err:
            return err.code, json.loads(err.read() or b'{}')

    def test_a_start_waits_for_an_install_under_way_then_starts(self) -> None:
        holder = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'])
        self.addCleanup(holder.wait)
        self.addCleanup(holder.kill)
        lock = self.data / '.installing'
        lock.write_text(str(holder.pid))
        refused = self.serve('start', '--seconds', '2')
        self.assertEqual(refused.returncode, 1)
        self.assertIn('being installed or updated', refused.stderr)
        self.assertIsNone(self.health(), 'the voice started while an install changed its folder')
        threading.Timer(2, lock.unlink).start()
        began = time.monotonic()
        started = self.serve('start')
        self.assertEqual(started.returncode, 0, started.stderr)
        self.assertGreaterEqual(time.monotonic() - began, 1.5)
        self.assertIsNotNone(self.health())

    def test_a_lock_left_by_a_killed_install_does_not_hold_a_start(self) -> None:
        dead = subprocess.Popen([sys.executable, '-c', 'pass'])
        dead.wait()
        (self.data / '.installing').write_text(str(dead.pid))
        started = self.serve('start')
        self.assertEqual(started.returncode, 0, started.stderr)

    def test_a_sentence_still_being_made_keeps_the_voice_up(self) -> None:
        # Idle after 3 s; the sentence takes 8 s to make. It is use: the voice answers it, and stays.
        started = self.serve('start', env={**self.env, 'READALONG_IDLE_MINUTES': '0.05'})
        self.assertEqual(started.returncode, 0, started.stderr)
        upstream = f'http://127.0.0.1:{self.upstream.server_address[1]}'
        status, made = self.ask('/v1/clips', {'input': 'Slow.', 'voice': 'slow', 'speed': 1, 'upstream': upstream})
        self.assertEqual(status, 200, made)
        self.assertIsNotNone(self.health(), 'the voice stopped right after answering')
        deadline = time.monotonic() + 20
        while self.health() is not None and time.monotonic() < deadline:
            time.sleep(0.2)
        self.assertIsNone(self.health(), 'the voice never idled out')

    def test_the_voice_stops_after_ten_quiet_minutes_as_the_readme_says(self) -> None:
        serve = the_service()
        without = {name: value for name, value in os.environ.items() if name != 'READALONG_IDLE_MINUTES'}
        with (
            unittest.mock.patch.dict(os.environ, without, clear=True),
            unittest.mock.patch.object(sys, 'argv', ['serve.py', 'run', '--data', str(self.data)]),
            unittest.mock.patch.object(serve, 'run', return_value=0) as run,
        ):
            serve.main()
        self.assertEqual(run.call_args.args[0].idle_minutes, 10)
        self.assertIn('stops after 10 minutes with nothing read', (HERE.parent / 'README.md').read_text(encoding='utf-8'))

    def test_no_audio_is_left_behind(self) -> None:
        temporary = self.data / 'tmp'
        left, others = temporary / 'readalong-clips-left', temporary / 'readalong-clips-others'
        for folder in (left, others):
            folder.mkdir(parents=True)
            (folder / 'x.wav').write_bytes(silence(10))
        os.utime(left, (time.time() - 86400,) * 2)  # a voice killed yesterday; the other's may be running
        env = {**self.env, **{name: str(temporary) for name in ('TMPDIR', 'TEMP', 'TMP')}}
        started = self.serve('start', env=env)
        self.assertEqual(started.returncode, 0, started.stderr)
        self.assertFalse(left.exists())
        self.assertEqual(len(list(temporary.glob('readalong-clips-*'))), 2)
        self.assertEqual(self.serve('stop').returncode, 0)
        deadline = time.monotonic() + 20
        while len(list(temporary.glob('readalong-clips-*'))) > 1 and time.monotonic() < deadline:
            time.sleep(0.1)
        self.assertEqual(list(temporary.glob('readalong-clips-*')), [others])

    def test_a_client_that_drops_its_connection_leaves_no_traceback(self) -> None:
        started = self.serve('start')
        self.assertEqual(started.returncode, 0, started.stderr)
        for _ in range(3):
            with socket.create_connection(('127.0.0.1', self.port)) as client:
                client.sendall(b'GET /health HTTP/1.1\r\nHost: x\r\n\r\n')
                time.sleep(0.2)
                # Closed with a reset, as a client that gives up mid-connection does.
                # Windows' linger holds two shorts, the others' two ints.
                client.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack('HH' if os.name == 'nt' else 'ii', 1, 0))
        time.sleep(0.5)
        self.assertIsNotNone(self.health())
        self.assertNotIn('Traceback', (self.data / 'server.log').read_text())

    # Every readalong on the Mac hears it, one reading aloud to its owner too: on CI alone.
    @unittest.skipUnless(sys.platform == 'darwin' and os.environ.get('CI'), 'dictation announces itself on macOS only')
    def test_the_service_hears_dictation_announced_on_a_mac(self) -> None:
        # Sent by another process, as Apple's is, to the service in the background.
        started = self.serve('start')
        self.assertEqual(started.returncode, 0, started.stderr)
        upstream = f'http://127.0.0.1:{self.upstream.server_address[1]}'
        _, made = self.ask('/v1/clips', {'input': 'A long sentence.', 'voice': 'af_heart', 'speed': 1, 'upstream': upstream})
        self.ask('/v1/claim', {'owner': 'reader', 'yields': False})
        _, play = self.ask('/v1/play', {'clip': made['clip'], 'owner': 'reader'})

        def state(seconds: float) -> str:
            return self.ask('/v1/wait', {'play': play['play'], 'owner': 'reader', 'seconds': seconds})[1]['state']

        announce('DictationIMNotificationOfAnotherKind')
        self.assertEqual(state(0.5), 'playing')
        announce('DictationIMNotificationWillStartListening')
        self.assertEqual(state(1.5), 'mic')
        self.assertEqual(self.ask('/v1/claim', {'owner': 'auto', 'yields': True})[1], {'granted': False, 'reason': 'mic'})
        announce('DictationIMNotificationStoppedListening')
        deadline = time.monotonic() + 5
        while not (granted := self.ask('/v1/claim', {'owner': 'auto', 'yields': True})[1]['granted']) and time.monotonic() < deadline:
            time.sleep(0.1)
        self.assertTrue(granted, 'the end of dictation was not heard')
        self.assertEqual(self.serve('stop').returncode, 0)
        self.assertIsNone(self.health())
        self.assertNotIn('cannot be listened for', (self.data / 'server.log').read_text())


class ConnectionTest(unittest.TestCase):
    """How long a connection may stay silent: for ever between two requests, a while within one."""

    def setUp(self) -> None:
        self.serve = the_service()
        folder = Path(tempfile.mkdtemp(prefix='readalong-test-'))
        self.addCleanup(shutil.rmtree, folder, True)
        patched = unittest.mock.patch.object(self.serve, 'REQUEST_S', 0.3)
        patched.start()
        self.addCleanup(patched.stop)
        with unittest.mock.patch.dict(os.environ, {'READALONG_MIC': 'off'}):
            self.service = self.serve.Service(folder, folder, 'token')
        self.service.is_ready = True
        server = self.serve.Server(('127.0.0.1', 0), self.serve.handler_for(self.service, lambda: None))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.port = server.server_address[1]

    def connect(self) -> socket.socket:
        client = socket.create_connection(('127.0.0.1', self.port), timeout=5)
        self.addCleanup(client.close)
        return client

    def request(self, route: str, body: str) -> bytes:
        return f'POST {route} HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Readalong-Token: token\r\nContent-Length: {len(body)}\r\n\r\n{body}'.encode()

    def answer(self, client: socket.socket) -> tuple[int, dict]:
        response = http.client.HTTPResponse(client)
        response.begin()
        return response.status, json.loads(response.read())

    def test_a_connection_kept_open_between_two_requests_is_never_closed(self) -> None:
        # Claude Code keeps one, and sends on it again 30 s later: closed meanwhile, that request could fail.
        client = self.connect()
        for silent in (0, 1, 1):
            time.sleep(silent)
            client.sendall(self.request('/v1/session', '{"session": "one"}'))
            self.assertEqual(self.answer(client)[0], 200)

    def test_an_answer_that_takes_longer_than_a_request_may_is_given(self) -> None:
        def wait(body: dict) -> dict:
            time.sleep(1)
            return {'state': 'playing'}

        client = self.connect()
        with unittest.mock.patch.object(self.service, 'wait', wait):
            client.sendall(self.request('/v1/wait', '{}'))
            self.assertEqual(self.answer(client), (200, {'state': 'playing'}))
        # And the connection serves on.
        client.sendall(self.request('/v1/session', '{"session": "one"}'))
        self.assertEqual(self.answer(client)[0], 200)

    def test_a_request_never_finished_is_closed_and_does_not_keep_the_voice_up(self) -> None:
        # Cut within its first line, its headers and its body, and sent without the token.
        whole = self.request('/v1/clips', '{"input": "Hi."}').replace(b'X-Readalong-Token: token\r\n', b'')
        for length in (6, 40, len(whole) - 3):
            client = self.connect()
            client.sendall(whole[:length])
            self.assertEqual(client.recv(4096), b'', f'after {length} bytes')
        self.assertFalse(self.service.is_working(), 'the voice counts as used for ever')

    def test_speech_its_client_never_takes_does_not_keep_the_voice_up(self) -> None:
        client = self.connect()
        audio = silence(100) + bytes(50 << 20)  # more than a connection holds by itself
        with unittest.mock.patch.object(self.service, 'synthesize', return_value=(audio, [])) as made:
            client.sendall(self.request('/v1/audio/speech', '{"input": "Hi."}'))
            deadline = time.monotonic() + 10
            while (not made.called or self.service.is_working()) and time.monotonic() < deadline:
                time.sleep(0.05)
        self.assertTrue(made.called)
        self.assertFalse(self.service.is_working(), 'the voice counts as used for ever')


class ModelTest(unittest.TestCase):
    """How the voice's model is loaded, and which of its two files is kept, with an engine of the test's own."""

    def setUp(self) -> None:
        self.serve = the_service()
        self.data = Path(tempfile.mkdtemp(prefix='readalong-test-'))
        self.addCleanup(shutil.rmtree, self.data, True)
        self.model = self.data / 'kokoro-v1.0.onnx'
        self.timed = self.data / 'kokoro-v1.0.timed.onnx'
        (self.data / 'voices.npz').write_bytes(b'voices')
        self.whole = b'the model' + self.serve.with_durations()
        self.opened: list[tuple[str, Any]] = []

        class Options:
            def __init__(self) -> None:
                self.intra_op_num_threads = 0
                self.entries: dict[str, str] = {}

            def add_session_config_entry(self, name: str, value: str) -> None:
                self.entries[name] = value

        def session(path: str, options: Any = None, **_: object) -> bytes:
            self.opened.append((Path(path).name, options))
            held = Path(path).read_bytes()
            if not held.startswith(b'the model'):
                raise RuntimeError('a damaged file')
            return held

        def voice(held: bytes, voices: str) -> Any:
            return unittest.mock.Mock(has_timings=held == self.whole, voices=unittest.mock.Mock(files=['af_heart']))

        kokoro = unittest.mock.Mock(side_effect=lambda path, voices: voice(session(path), voices), from_session=voice)
        modules = {'onnxruntime': unittest.mock.Mock(SessionOptions=Options, InferenceSession=session), 'kokoro_onnx': unittest.mock.Mock(Kokoro=kokoro)}
        for patched in (
            unittest.mock.patch.dict(sys.modules, modules),
            unittest.mock.patch.object(self.serve, 'log'),
            unittest.mock.patch.object(self.serve, 'IS_WINDOWS', False),
        ):
            patched.start()
            self.addCleanup(patched.stop)

    def load(self, model: str = 'kokoro-v1.0.onnx', is_installed: bool = True) -> Any:
        if is_installed:
            (self.data / 'ready.json').write_text('{}')
        with unittest.mock.patch.dict(os.environ, {'READALONG_MIC': 'off'}):
            service = self.serve.Service(self.data, self.data, 'token')
        service.load(self.data / model, self.data / 'voices.npz')
        self.assertTrue(service.is_ready)
        return service

    def held(self) -> list[str]:
        return sorted(path.name for path in self.data.glob('kokoro*'))

    def test_the_engine_has_four_threads_at_most_which_do_not_wait_busily(self) -> None:
        for cores, threads in ((12, 4), (2, 2), (None, 1)):
            self.opened.clear()
            self.model.write_bytes(b'the model')
            self.timed.write_bytes(b'damaged!!' + self.serve.with_durations())
            with unittest.mock.patch.object(self.serve.os, 'cpu_count', return_value=cores):
                self.load()
            # The timed file, then the plain one in its place.
            self.assertEqual([name for name, _ in self.opened], [self.timed.name, self.model.name])
            for name, options in self.opened:
                self.assertEqual(options.intra_op_num_threads, threads, name)
                self.assertEqual(options.entries, {'session.intra_op.allow_spinning': '0', 'session.inter_op.allow_spinning': '0'}, name)

    def test_the_model_is_kept_once(self) -> None:
        # As 0.4.0 left it: the download alone, or with the copy made from it; and half a copy where the disk was full.
        half = {'kokoro-v1.0.timed.part': b'the m'}
        for former in ({}, {self.timed.name: self.whole}, half, {self.timed.name: self.whole, **half}):
            self.model.write_bytes(b'the model')
            for name, content in former.items():
                (self.data / name).write_bytes(content)
            self.assertTrue(self.load().health()['timed'])
            self.assertEqual(self.held(), [self.timed.name], former)
            self.assertEqual(self.timed.read_bytes(), self.whole)
            # The next start finds that one file.
            self.assertTrue(self.load().health()['timed'])
            self.timed.unlink()

    def test_a_model_of_the_persons_own_is_never_deleted(self) -> None:
        theirs = self.data / 'theirs' / 'kokoro-v1.0.onnx'
        theirs.parent.mkdir()
        theirs.write_bytes(b'the model')
        self.assertTrue(self.load(str(theirs)).health()['timed'])
        self.assertTrue(theirs.exists())
        # Nor one in a folder the voice was not installed in, by whatever name.
        (self.data / 'ready.json').unlink()
        self.model.write_bytes(b'the model')
        self.assertTrue(self.load(is_installed=False).health()['timed'])
        self.assertTrue(self.model.exists())

    def test_with_no_room_for_the_copy_the_model_is_kept_and_read_from(self) -> None:
        self.model.write_bytes(b'the model')
        with unittest.mock.patch.object(self.serve.os, 'fsync', side_effect=OSError(28, 'No space left on device')):
            health = self.load().health()
        self.assertEqual((health['model'], health['timed']), (True, False))
        self.assertEqual(self.held(), [self.model.name], 'half a copy is left')

    def test_a_timed_model_that_does_not_load_leaves_the_plain_one(self) -> None:
        self.model.write_bytes(b'the model')
        self.timed.write_bytes(b'damaged!!' + self.serve.with_durations())
        health = self.load().health()
        self.assertEqual((health['model'], health['timed']), (True, False))
        self.assertTrue(self.model.exists())

    def test_a_timed_file_that_lost_its_end_is_read_from_all_the_same(self) -> None:
        self.timed.write_bytes(b'the model')
        health = self.load().health()
        self.assertEqual((health['model'], health['timed']), (True, False))

    def test_a_damaged_model_alone_is_said_to_be_missing_so_that_it_is_installed_again(self) -> None:
        self.timed.write_bytes(b'damaged')
        service = self.load()
        self.assertFalse(service.health()['model'])
        with self.assertRaises(self.serve.Refused) as refused:
            service.synthesize('Hi.', 'af_heart', 1.0)
        self.assertEqual(refused.exception.code, 'no-model')


ANNOUNCE = """
import ctypes, sys
P = ctypes.c_void_p
cf = ctypes.CDLL('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
cf.CFStringCreateWithCString.restype, cf.CFStringCreateWithCString.argtypes = P, [P, ctypes.c_char_p, ctypes.c_uint32]
cf.CFNotificationCenterGetDistributedCenter.restype = P
cf.CFNotificationCenterPostNotification.argtypes = [P, P, P, P, ctypes.c_ubyte]
name = cf.CFStringCreateWithCString(None, sys.argv[1].encode(), 0x08000100)
cf.CFNotificationCenterPostNotification(cf.CFNotificationCenterGetDistributedCenter(), name, None, None, 1)
"""


def announce(name: str) -> None:
    """Sends a macOS distributed notification from a process of its own."""
    subprocess.run([sys.executable, '-I', '-c', ANNOUNCE, name], check=True, timeout=30)


class FrenchSpellingTest(unittest.TestCase):
    """What espeak-ng is given to read French: no model needed."""

    def setUp(self) -> None:
        sys.path.insert(0, str(HERE))
        try:
            import serve
        finally:
            sys.path.pop(0)
        self.serve = serve

    def test_a_french_word_says_its_th_as_t(self) -> None:
        said = self.serve.spelled_for
        self.assertEqual(said('Les rythmes sont variés.', 'fr-fr'), 'Les rytmes sont variés.')
        self.assertEqual(said("L'algorithme, l'arithmétique et Authentique.", 'fr-fr'), "L'algoritme, l'aritmétique et Autentique.")
        self.assertEqual(said('enthousiasme, lithium, maths, méthode', 'fr-fr'), 'entousiasme, litium, mats, métode')
        # English words in a French sentence are read as English.
        self.assertEqual(said('Le thread GitHub, the path, with token.', 'fr-fr'), 'Le thread GitHub, the path, with token.')
        # Only French is respelled.
        self.assertEqual(said('The rhythm of rythmes.', 'en-us'), 'The rhythm of rythmes.')

    def test_an_english_word_in_french_or_italian_is_said_in_its_sounds(self) -> None:
        french = lambda sounds: self.serve.borrowed(sounds, 'fr-fr')
        self.assertEqual(french('stɹˈɛs'), 'stʁˈɛs')
        self.assertEqual(french('dɪzˈaɪn'), 'dizˈajn')
        self.assertEqual(french('pˈɑːɹkɪŋ'), 'pˈaʁkiŋ')
        self.assertEqual(french('lˈiːdɚ'), 'lˈidœʁ')
        self.assertEqual(french('hˈʊk'), 'ˈuk')
        self.assertEqual(french('ʃˈoʊ'), 'ʃˈo')
        self.assertEqual(french('θɹˈɛd'), 'tʁˈɛd')
        self.assertEqual(self.serve.borrowed('stɹˈiːmɪŋ', 'it'), 'strˈimiŋ')
        self.assertEqual(self.serve.borrowed('bˈɪznəs', 'it'), 'bˈiznes')
        # No English sound is left for a voice that does not say it.
        for sounds in self.serve.BORROWED.values():
            for _, own in sounds:
                self.assertFalse(set(own) & set('ɹɚɝɜʌæɒɪʊθðh'), own)

    def test_the_words_named_english_are_read_by_english_rules(self) -> None:
        langs = self.serve.word_languages(6, 'fr-fr', [(1, 3), (5, 9)])
        self.assertEqual(langs, ['fr-fr', 'en-us', 'en-us', 'fr-fr', 'fr-fr', 'en-us'])
        # An English sentence is English throughout, in its voice's accent.
        self.assertEqual(self.serve.word_languages(3, 'en-gb', [(0, 2)]), ['en-gb'] * 3)
        self.assertEqual(self.serve.english_of({'english': [[1, 3]]}), ((1, 3),))
        self.assertEqual(self.serve.english_of({}), ())
        with self.assertRaises(self.serve.Refused):
            self.serve.english_of({'english': ['x']})

    def test_each_language_has_its_rules(self) -> None:
        self.assertEqual(self.serve.accent('ef_dora', 'es'), 'es')
        self.assertEqual(self.serve.accent('pf_dora', 'pt'), 'pt-br')
        # German is read by an English voice, with German rules.
        self.assertEqual(self.serve.accent('af_heart', 'de'), 'de')
        self.assertEqual(self.serve.accent('bf_emma', 'en'), 'en-gb')

    def test_espeak_marks_of_another_language_are_not_said(self) -> None:
        self.assertEqual(self.serve.SWITCH.sub('', '(en)hˈʊk(fr) e (en)pˈʊʃ(fr), (pt-br)x'), 'hˈʊk e pˈʊʃ, x')
        # Brackets in what is said are kept.
        self.assertEqual(self.serve.SWITCH.sub('', '(ˈa)'), '(ˈa)')
        # With tied sounds a mark comes with ties between its letters, and is made whole.
        whole = lambda said: self.serve.TIED_SWITCH.sub(lambda mark: mark.group(0).replace('^', ''), said)
        self.assertEqual(whole('(^e^n)d^ʒˈaz(^i^t) (^e^n-^u^s)'), '(en)d^ʒˈaz(it) (en-us)')


if __name__ == '__main__':
    unittest.main()
