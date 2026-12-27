# Agent access, documents and the terminal

1. **Protect an unanswered question**

   1. Anyone with a token is an agent, your own terminal included.
   2. An idea is kept back from agents while it is due today and unanswered, or while `study` has put a question about it that nobody has answered. Lists mark it `waiting`; its own page comes without its sentence, lesson, picture and answers. What `plan`, `apply` and `edit` say about it does not repeat them either.
   3. `idea` with `peek` opens an idea that is due, for someone who would rather read than be asked. It never shows the answers to questions, and does not open an idea whose question is on the table. Whoever wants to see that answer gives up, which counts as a miss. When a missed question is put again, the idea closes again.
   4. With `practice`, `idea` lists only ready questions about that idea alone and reports the time of its latest recorded lesson if there is one. MCP gives that time to the minute in UTC in both text and data. The same answers stay hidden.

2. **Study over MCP**

   1. `/mcp` speaks the 2026-07-28 specification and the older handshakes, without sessions. Every result has text, data, and what to do next. Choices arrive in a mixed order. What cannot be asked in words is passed over and named at the end.
   2. A client connects through OAuth. Access lasts eight hours, is good only at `/mcp` and renews itself; a renewal key used twice closes the connection. A connection can be read-only.
   3. Clients that show MCP Apps get the question as a page with its picture. It loads nothing from the web, and the model hears how it went.

3. **Edit the declaration as a document**

   The declaration is a real document. `scry pull` writes it as Markdown, you or an agent edit it, `scry plan` says what would change, `scry apply` makes it so.

   1. The last line is a stamp. A topic or idea missing from a whole, stamped document is put away, never deleted. Without the stamp nothing is put away. Putting away more than half needs `sure`. Unknown or repeated IDs stop the whole plan.
   2. A change somebody else made since the pull stands, and the plan names it.
   3. `- [ ]` is a wish: Scry writes it once, at most twelve for each apply. A line with only a name is written up. A new topic of only names is written in one go around them.
   4. `apply` is one change that `undo` takes back, with what its wishes wrote. What was changed afterwards stays.
   5. To an agent, a sentence that is about to be asked reads "to be asked today". `peek` shows it, since the document is yours.

4. **Use the command line safely**

   1. Every operation works by its own name, with `--help` and `--json`. Titles work in place of IDs.
   2. Exit codes: 0 done, 1 broken, 2 wrong use, 3 sign in, 4 not found, 5 refused, 6 plan, 7 unavailable, 130 stopped.
   3. Settings are in `~/.config/scry/config.json`, readable only by you. A token goes only to the address that gave it, and never over plain http to another computer.
   4. In a pipe each line is an answer. In a terminal that can only print, the session waits after each lesson and answer.
