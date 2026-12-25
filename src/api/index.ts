// Every command, and how to run one. To add a feature, add a command to one of
// these groups: it is then in the HTTP API, in MCP, and there for the interface.
import { z } from 'zod'
import { clips } from './clips.ts'
import { CommandError, type Command, type Context, type Host } from './command.ts'
import { notes } from './notes.ts'
import { playing } from './playing.ts'
import { song } from './song.ts'
import { tracks } from './tracks.ts'
import { view } from './view.ts'

export const COMMANDS = { ...song, ...tracks, ...clips, ...notes, ...playing, ...view }
export type Name = keyof typeof COMMANDS
export type Input<K extends Name> = z.input<(typeof COMMANDS)[K]['input']>
export type Result<K extends Name> = ReturnType<(typeof COMMANDS)[K]['run']>

/** The same, for callers that only know the name while running. */
export const command = (name: string): Command => {
  if (!Object.hasOwn(COMMANDS, name)) throw new CommandError(`There is no command "${name}".`)
  return COMMANDS[name as Name] as unknown as Command
}

/** Checks the input and runs a command. Edits with the same `gesture` in a row undo as one. */
export function run(host: Host, name: string, input: unknown = {}, gesture: string | null = null): unknown {
  const { input: schema, run } = command(name)
  const checked = schema.safeParse(input)
  if (!checked.success) throw new CommandError(z.prettifyError(checked.error))
  const ctx: Context = { ...host, edit: (change) => host.store.edit(change, gesture) }
  return run(ctx, checked.data)
}

/** Lets the interface run commands by name, with everything typed. Problems are shown as a notice. */
type Act = <K extends Name>(name: K, input?: Input<K>, gesture?: string | null) =>
  Result<K> extends Promise<infer T> ? Promise<T | undefined> : Result<K> | undefined
export type { Act }

export const makeAct = (host: Host): Act => ((name: Name, input?: unknown, gesture?: string | null) => {
  const fail = (e: Error) => { host.store.select({ notice: e.message }) }
  try {
    const result = run(host, name, input, gesture)
    return result instanceof Promise ? result.catch(fail) : result
  } catch (e) { fail(e as Error) }
}) as Act
