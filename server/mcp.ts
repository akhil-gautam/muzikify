// Offers every command as an MCP tool. Files go by path here, because their
// contents would fill up the conversation.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { Command, OutFile } from '../src/api/command.ts'
import { COMMANDS } from '../src/api/index.ts'
import { HOME } from './library.ts'

export type Run = (name: string, input: unknown) => Promise<unknown>

const INSTRUCTIONS = `Muzikify is a music studio. A song has tracks, each with one instrument; tracks have clips; clips have notes.
Times are in beats and pitches are MIDI note numbers (60 is middle C).
Start with get_song. To write music, use add_track and then add_clip with a whole part of notes at once, inside the range list_instruments gives for the instrument (pass a name or family to it: the full list is long).
Every change can be undone with undo. If the app is open in a browser, changes show there at once; play, record and other live sound need it open.`

const resolve = (file: string) => path.resolve(file.replace(/^~(?=$|[\\/])/, os.homedir()))

function readFile(file: string) {
  const full = resolve(file)
  if (!/\.(muzikify|json|midi?)$/i.test(full)) throw new Error('Only .muzikify, .json, .mid and .midi files can be opened.')
  return { name: path.basename(full), data: fs.readFileSync(full).toString('base64') }
}

/** Never writes over a file. */
function writeFile({ name, bytes }: OutFile, saveTo?: string) {
  const { name: stem, ext } = path.parse(name)
  let full = saveTo ? resolve(saveTo) : path.join(HOME, 'exports')
  if (!saveTo) fs.mkdirSync(full, { recursive: true })
  if (fs.existsSync(full) && fs.statSync(full).isDirectory()) {
    const dir = full
    full = path.join(dir, name)
    for (let i = 2; fs.existsSync(full); i++) full = path.join(dir, `${stem} ${i}${ext}`)
  } else if (path.extname(full).toLowerCase() !== ext) throw new Error(`The file name must end in ${ext}.`)
  try { fs.writeFileSync(full, bytes, { flag: 'wx' }) } catch (e) {
    throw (e as NodeJS.ErrnoException).code === 'EEXIST' ? new Error(`${full} already exists. Choose another name.`) : e
  }
  return { path: full, bytes: bytes.length }
}

export function createMcp(run: Run) {
  const server = new McpServer({ name: 'muzikify', version: '0.1.0' }, { instructions: INSTRUCTIONS })
  for (const [name, { description, input, file, reads }] of Object.entries(COMMANDS) as [string, Command][]) {
    const inputSchema: z.ZodObject = file === 'in' ? z.strictObject({ path: z.string().describe('Path of the file on this computer') })
      : file === 'out' ? z.strictObject({ ...input.shape, saveTo: z.string().describe(`Path for the file, or a folder. Leave out for ${path.join(HOME, 'exports')}`).optional() })
        : input
    server.registerTool(name, {
      description: file === 'out' ? `${description} Saves it on this computer and gives its path.` : description,
      inputSchema, annotations: { readOnlyHint: !!reads && !file, openWorldHint: false },
    }, async (args: Record<string, unknown>) => {
      try {
        const { saveTo, ...rest } = args
        let result = await run(name, file === 'in' ? readFile(args.path as string) : rest)
        if (file === 'out') result = writeFile(result as OutFile, saveTo as string | undefined)
        return { content: [{ type: 'text' as const, text: JSON.stringify(result ?? { done: true }) }] }
      } catch (e) {
        return { isError: true, content: [{ type: 'text' as const, text: (e as Error).message }] }
      }
    })
  }
  return server
}
