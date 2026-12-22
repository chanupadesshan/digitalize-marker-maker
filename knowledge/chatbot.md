# Chatbot (user, 2026-12-22)

The user wants a chatbot in the app and asked to build the **layer between the chatbot and the database first**.
Then (same day): "build the chat window and connect the AI, use a very very cheap model". Built:

- `backend/chat_data.py`: what the chatbot may read.
- `backend/chat.py`: the question goes to the AI on OpenRouter (`/api/chat`). Written with LangChain (user,
  2026-12-22: "use simple chat.py, like LangChain"); the versions are fixed in `requirements.txt`.
- `frontend/src/chat.ts`: the chat window, "MarkerPlan AI", opened with **Ask AI** at the top right. The user asked
  for the button to stand out and have a better name (2026-12-22).

## The model and the cost

- Model: `qwen/qwen3.7-flash` through OpenRouter ($0.03 per million tokens in, $0.13 out, on 2026-12-22), with
  thinking off. `OPENROUTER_CHAT_MODEL` in `backend/.env` changes it. It must be a model that can call functions.
- Every question is counted on the AI spend page as **Chat**.
- **Rule:** the question, the last 10 messages and the job data asked for are sent to the AI. The person's name is not.
- The chat is not saved: refreshing the page starts a new one.
- It answers how-to questions from a short text in `chat.py`, taken from the User guide. When the guide changes,
  change that text too.

## Administrators only, anything (user, 2026-12-22)

"Ask is used by admin only, so give me full permission to ask anything."

- **Rule:** only an Administrator sees **Ask AI** and can use `/api/chat`.
- **Rule:** the chat may answer about everything in the app: jobs, users (with email), factories, table lengths,
  settings, activity log and AI spend. **Never passwords.** It still only reads.
- **Rule:** users, factories, activity and spend are sent to the AI only when the question asks about them.
- **Rule:** each administrator may ask 20 questions a day (user, 2026-12-22: "add daily quota"). The day starts
  again at midnight, Sri Lanka time. A question counts when it reached the AI. `DAILY` in `chat.py` sets the number.
- The app has user accounts, not employee records.
- General questions are answered from the AI's own knowledge.

## Invented answers (2026-12-22)

The first real question, "Which jobs are in progress?", was answered with jobs and contracts that do not exist: the
cheap model made one call and never used a tool. So:

- **Rule:** the newest jobs, the job counts and the open job's quantities are sent with every question.
- **Rule:** a job number, or any number of 3 digits or more, that is not in what the AI was given is not shown.
  The AI is asked once more, then the person is told the answer could not be checked.
- **Rule:** the job cards and the size chart under an answer are made by code from the database, not from the AI's
  words. The user asked for more creative answers and a nicer chat.

## How it talks to the database

```
person -> chat window -> server -> AI
                          AI asks: "get_quantities, job 27"
                          LangChain runs the tool: chat_data.call(signed-in user, ...) -> database
                          the answer goes back to the AI, which writes it in words
```

- **Rule:** the AI never writes SQL and never connects to the database. It can only name one of the functions below.
- **Rule:** the chatbot only reads. The connection is read-only, so the database refuses any change.
- **Rule:** a person gets only what the app already shows them. The user is taken from the sign-in, never from
  what the AI or the chat message says.
- **Rule:** numbers are added up by the code, not by the AI.
- **Rule:** passwords are never given to the chatbot.

| Function | Answers |
|---|---|
| `list_jobs` | Which jobs are there? (search by contract, style, person, factory; in progress or done) |
| `get_quantities` | Quantity of every size, per PO and added up |
| `get_fabrics` | The BOM: fabrics, where each is used, quantity per piece, colors |
| `get_pattern_details` | Which pattern is cut from which fabric |
| `get_marker_results` | Pieces cut, not planned, over cut, plies, efficiency, meters per piece, problems |

| Role | List of jobs | Inside a job |
|---|---|---|
| Administrator | All | All |
| Marker creator | Own | Own |
| Dashboard viewer | All | No |

The marker results are the summary saved with the job (`jobs.metrics`, see [saved-jobs.md](saved-jobs.md)), so
they exist only after the PO, BOM and pattern checks are done.
