# AI spend (the AI spend page)

Only an Administrator can open the AI spend page or read `/api/spend`.

Two things cost money, both on OpenRouter: reading screenshots with the vision model (POs, BOMs and pattern
details), and questions to the chat (since 2026-12-22, see [chatbot.md](chatbot.md)). Planning markers, editing and
Excel downloads are free, and so is reading with the offline OCR. Chat questions are shown as **Chat** and are not
counted as screenshots.

- OpenRouter answers every call with its price in US dollars (`usage.cost`). That number is saved with the person
  who uploaded the screenshot, the type (PO, BOM or pattern details), the model and the tokens.
- One screenshot can take several calls (a BOM is read in two halves, a slow call is asked a second time, a pattern
  is read again when the rows do not match). All of them are paid, so all of them count; they share one screenshot.
- Counting starts from the day this was added. Older spending is only on the OpenRouter website.
- Saving the price never stops the reading: if it fails, the screenshot is still read.
