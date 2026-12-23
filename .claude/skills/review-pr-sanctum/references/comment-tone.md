# Comment tone

Comments are written in English to a teammate. Aim for clear, friendly and specific.

- **Lead with the problem and its effect**, not the rule. Say "When `start_date == end_date` this returns 0 rows because the end bound is exclusive", not "Wrong date handling."
- **Suggest a fix** when you have one. Use a short code snippet in a ```js block if it helps.
- **Ask when the intent is unclear.** Phrase it as a question: "Is this meant to exclude cancelled orders? The old query included them."
- **Keep it short.** Aim for one to four sentences. There should be no preamble such as "Great work, but…" on every comment.
- **Label nits** with a `nit:` prefix so the author knows they're optional.
- **Critique the code, not the person.** Say "this query…" rather than "you forgot…".
- **Don't mention AI** or say that the review was automated.
