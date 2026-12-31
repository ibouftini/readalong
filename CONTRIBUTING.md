# Contributing to readalong

To report a problem or suggest a change, open an issue. To change the code, open a pull request. Before
you do, run the checks listed under [Development](README.md#development).

## When something can fail

Before anything new is merged, answer in the pull request:

1. What can go wrong, and who would notice? "Nothing" is a valid answer.
2. Can readalong repair it alone? Then repair it, and log it.
3. Can the person do something about it? Add a line to `hooks/problems.ts`: what happened, what to do, a
   new number. Add the same line to the table in the README.
4. Has Claude stopped, or is it waiting, while the person may be looking away? Only then make a sound.
5. Add a test that makes it fail, and check what is shown or heard.
6. Never put in a message or a report: a reply, a prompt, a path, a name, an address, or another
   program's error text.

Tests check part of this: `tests/problems.test.tsx` and `server/test_problems.py`.
