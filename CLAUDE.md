# Muzikify

Every feature must be usable over the HTTP API and MCP as well as in the app:

- Anything that changes the song, playback, selection or view is a command in `src/api`. The interface runs it with `act(...)`; the API and MCP pick it up from the registry in `src/api/index.ts`.
- Never give interface code the writable `Store`, `Transport` or `Engine`, and do not keep feature state in `useState`: put it in `Ui` (`src/project/store.ts`) so commands can reach it.
- A command's `description` and its inputs' `.describe()` are the only documentation API and MCP users see.
- Code in `src/api` must also run in Node without a tab. What differs between the two is in `Host`: `src/api/tab.ts` and `server/headless.ts`.
- `npm run test:api` must use every command. See README.md for the rest.
