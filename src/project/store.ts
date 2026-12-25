import { useSyncExternalStore } from 'react'
import { findClip, newProject, type Clip, type Note, type Project } from './model.ts'

export type Tab = 'instrument' | 'roll' | 'mixer'

export interface Ui {
  /** The track being played, recorded and edited. */
  trackId: string
  clipIds: ReadonlySet<string>
  /** The clip shown in the piano roll. */
  openClip: string | null
  tab: Tab
  /** What Delete, Copy and the rest act on. */
  focus: 'arrangement' | 'roll'
  metronome: boolean
  countIn: boolean
  notice: string
  /** Notes selected in the open clip. */
  noteIds: ReadonlySet<string>
  /** The arrangement's grid in beats, or 0 for whole bars. */
  snap: number
  /** Pixels per beat. */
  arrangeZoom: number
  tool: 'draw' | 'select'
  /** The piano roll's grid in beats. */
  grid: number
  /** Pixels per beat, or null to fit the clip. */
  rollZoom: number | null
  /** Where the typing keys play. */
  octave: number
  /** In pixels, or null for the usual height. */
  editorHeight: number | null
  /** The demo piece chosen for trying out instruments, and whether it is playing. */
  piece: string
  piecePlaying: boolean
  /** How far an audio export is, 0 to 1, or null when there is none. */
  exporting: number | null
  /** Connected MIDI devices, or null before connecting. */
  midi: string[] | null
}

/** The song and selection as the interface sees them. Changes go through commands (src/api). */
export type StoreView = Pick<Store, 'state' | 'project' | 'ui' | 'subscribe' | 'canUndo' | 'canRedo' | 'endGesture'>

export interface State { project: Project; ui: Ui }

const HISTORY = 300

/** The one source of truth for the song and the selection, with undo for the song. */
export class Store {
  state: State
  /** What was last copied. Clips keep how many tracks below the first each one was. */
  clipboard: { clips: { clip: Clip; row: number }[]; notes: Note[] } = { clips: [], notes: [] }
  private past: Project[] = []
  private future: Project[] = []
  private gesture: string | null = null
  private listeners = new Set<() => void>()

  constructor(project = newProject()) {
    this.state = {
      project,
      ui: {
        trackId: project.tracks[0]?.id ?? '', clipIds: new Set(), openClip: null, tab: 'instrument', focus: 'arrangement',
        metronome: false, countIn: true, notice: '', noteIds: new Set(), snap: 0, arrangeZoom: 22, tool: 'draw', grid: 0.25, rollZoom: null,
        octave: 4, editorHeight: null, piece: 'Für Elise', piecePlaying: false, exporting: null, midi: null,
      },
    }
  }

  get project() { return this.state.project }
  get ui() { return this.state.ui }
  get canUndo() { return this.past.length > 0 }
  get canRedo() { return this.future.length > 0 }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private emit(project: Project, ui = this.state.ui) {
    // Never leave the selection pointing at something that is gone.
    const clips = new Set(project.tracks.flatMap((t) => t.clips.map((c) => c.id)))
    if (!project.tracks.some((t) => t.id === ui.trackId)) ui = { ...ui, trackId: project.tracks[0]?.id ?? '' }
    if ([...ui.clipIds].some((id) => !clips.has(id))) ui = { ...ui, clipIds: new Set([...ui.clipIds].filter((id) => clips.has(id))) }
    if (ui.openClip && !clips.has(ui.openClip)) ui = { ...ui, openClip: null }
    const old = this.state.ui
    if (ui.openClip !== old.openClip) ui = { ...ui, rollZoom: null, noteIds: ui.noteIds === old.noteIds ? new Set() : ui.noteIds }
    if (ui.noteIds.size) {
      const notes = new Set(findClip(project, ui.openClip)?.notes.map((n) => n.id))
      if ([...ui.noteIds].some((id) => !notes.has(id))) ui = { ...ui, noteIds: new Set([...ui.noteIds].filter((id) => notes.has(id))) }
    }
    this.state = { project, ui }
    this.listeners.forEach((l) => l())
  }

  /** Changes the song. Edits with the same `gesture` in a row undo as one. */
  edit(change: (p: Project) => Project, gesture: string | null = null) {
    const { project } = this.state
    const next = change(project)
    if (next === project) return
    if (!gesture || gesture !== this.gesture) {
      this.past.push(project)
      if (this.past.length > HISTORY) this.past.shift()
    }
    this.future = []
    this.gesture = gesture
    this.emit(next)
  }

  /** Called when the mouse button or key is let go: the next edit is a new step. */
  endGesture() {
    if (!this.gesture?.startsWith('record')) this.gesture = null
  }

  undo() { this.travel(this.past, this.future) }
  redo() { this.travel(this.future, this.past) }
  private travel(from: Project[], to: Project[]) {
    const project = from.pop()
    if (!project) return
    to.push(this.state.project)
    this.gesture = null
    this.emit(project)
  }

  select(patch: Partial<Ui>) { this.emit(this.state.project, { ...this.state.ui, ...patch }) }
}

export function useStore<T>(store: StoreView, pick: (s: State) => T): T {
  return useSyncExternalStore(store.subscribe, () => pick(store.state))
}
