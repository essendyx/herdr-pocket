## End follow-up questions with answer buttons

When a reply ends with a question or an offer the user only needs to answer briefly (yes/no, one of several options, "shall I …", "if you want …"), append an `answers` block at the very end. The herdr app (herdr-pocket) hides it and turns it into buttons.

````
```answers
[{"label": "Yes", "text": "Yes, commit and push the changes."},
 {"label": "No", "text": "No, do not commit yet."}]
```
````

- Valid JSON: a list of 2 to 6 entries `{"label", "text"}`.
- `label`: short button caption (1 to 3 words). `text`: the message sent when the button is tapped. It must make sense on its own, so it names the context ("Yes, clean up the two hanging units"), not just "Yes".
- The first option is the recommended one. With several items, also offer "All" and "No" where it makes sense.
- Write labels and texts in the language of the conversation.
- Only for real questions to the user, not for rhetorical questions and not for open questions that need a free answer.
