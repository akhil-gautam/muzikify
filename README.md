# Muzikify

A music studio in the browser: 63 modelled instruments, multitrack recording, a piano roll, a mixer, and MIDI and WAV export.

    npm install
    npm run dev        # needs Rust, for the sound engine

## API and MCP

Everything the app can do is a command, and every command is available over HTTP and MCP. Both come with `npm run dev` and `npm run preview`.

- **With the app open in a browser**, commands act on the open song and show there at once. With several tabs, they go to the one used last. Browsers keep sound off until you click in the tab once.
- **With no tab open**, commands work on the song used last. Everything works except live sound: playing, recording, pressing keys, demo playback and MIDI devices.

Songs are kept in the browser and also in `~/.muzikify/songs`, which is how both ways share them. Set `MUZIKIFY_HOME` to use another folder.

### MCP

While the app is running (the port is the one Vite prints):

    claude mcp add --transport http muzikify http://localhost:5173/mcp

Or let the MCP client start it. This uses the running app if there is one, and works without it if not. It needs `npm run wasm` to have been run once.

    claude mcp add muzikify -- node /path/to/muzikify/server/stdio.ts

Tools take and give files by path. Exports go to `~/.muzikify/exports` unless told otherwise, and never replace a file.

### HTTP

    curl localhost:5173/api                      # every command and its input
    curl localhost:5173/api/openapi.json         # the same, as OpenAPI 3.1

    curl localhost:5173/api/commands/add_track -d '{"instrument": "Cello"}'
    curl localhost:5173/api/commands/add_clip -d '{"notes": [{"start": 0, "length": 2, "pitch": 48}]}'
    curl localhost:5173/api/commands/export_audio -d '{}' -o song.wav

Results are JSON, except for exports, which are the file itself. Problems come back as `{"error": "…"}`. Only programs on this computer can use the API; requests from other websites are refused.

To host the built files somewhere without this server, build with `MUZIKIFY_API=off npm run build`.

## Adding a feature

Add a command to one of the groups in `src/api` and call it from the interface with `act('its_name', { … })`. It is then in the HTTP API, OpenAPI and MCP without further work. The interface can only read the song (`Studio` in `src/ui/studio.tsx`), so a feature that skips this does not compile. `npm run test:api` fails until the new command is used in it.

## Tests

    npm test                 # sound engine
    npm run test:project     # songs, files and rendering
    npm run test:api         # HTTP and MCP, with and without a tab
    npm run test:browser     # the app in Chrome
