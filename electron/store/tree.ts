import Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import type { ProviderId } from '../../shared/chunk'

/**
 * The conversation tree for ONE story.
 *
 * There is no story_id column because there is no shared table — each story has
 * its own database file inside its own folder. A query here physically cannot
 * return another story's rows.
 *
 * Branch isolation is structural: context is assembled by walking parent_id from
 * a head to the root, so a sibling is unreachable by construction. Do not
 * reintroduce sibling filtering as the mechanism — the moment isolation depends
 * on a WHERE clause it becomes a bug waiting to happen.
 */

const SCHEMA_VERSION = 1

export interface StoryNode {
  id: string
  parentId: string | null
  role: 'user' | 'assistant'
  content: string
  provider: ProviderId | null
  model: string | null
  createdAt: string
  meta: Record<string, unknown>
}

export interface Branch {
  id: string
  name: string
  headNodeId: string | null
  gitBranch: string
  createdAt: string
}

interface NodeRow {
  id: string
  parent_id: string | null
  role: 'user' | 'assistant'
  content: string
  provider: string | null
  model: string | null
  created_at: string
  meta_json: string | null
}

interface BranchRow {
  id: string
  name: string
  head_node_id: string | null
  git_branch: string
  created_at: string
}

function toNode(row: NodeRow): StoryNode {
  return {
    id: row.id,
    parentId: row.parent_id,
    role: row.role,
    content: row.content,
    provider: row.provider as ProviderId | null,
    model: row.model,
    createdAt: row.created_at,
    meta: row.meta_json ? (JSON.parse(row.meta_json) as Record<string, unknown>) : {},
  }
}

function toBranch(row: BranchRow): Branch {
  return {
    id: row.id,
    name: row.name,
    headNodeId: row.head_node_id,
    gitBranch: row.git_branch,
    createdAt: row.created_at,
  }
}

export class StoryTree {
  private readonly db: Database.Database

  constructor(dbPath: string) {
    this.db = new Database(dbPath)
    this.db.pragma('journal_mode = WAL')
    this.db.pragma('foreign_keys = ON')
    this.migrate()
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS nodes (
        id         TEXT PRIMARY KEY,
        parent_id  TEXT REFERENCES nodes(id) ON DELETE CASCADE,
        role       TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
        content    TEXT NOT NULL,
        provider   TEXT,
        model      TEXT,
        created_at TEXT NOT NULL,
        meta_json  TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_nodes_parent ON nodes(parent_id);

      CREATE TABLE IF NOT EXISTS branches (
        id           TEXT PRIMARY KEY,
        name         TEXT NOT NULL,
        head_node_id TEXT REFERENCES nodes(id),
        git_branch   TEXT NOT NULL UNIQUE,
        created_at   TEXT NOT NULL
      );
    `)
    this.db
      .prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)')
      .run('schema_version', String(SCHEMA_VERSION))
  }

  close(): void {
    this.db.close()
  }

  get isOpen(): boolean {
    return this.db.open
  }

  // ── meta ──────────────────────────────────────────────────────────────

  getMeta(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as
      | { value: string }
      | undefined
    return row?.value
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = ?')
      .run(key, value, value)
  }

  // ── nodes ─────────────────────────────────────────────────────────────

  append(input: {
    parentId: string | null
    role: 'user' | 'assistant'
    content: string
    provider?: ProviderId | null
    model?: string | null
    meta?: Record<string, unknown>
  }): StoryNode {
    const node: NodeRow = {
      id: randomUUID(),
      parent_id: input.parentId,
      role: input.role,
      content: input.content,
      provider: input.provider ?? null,
      model: input.model ?? null,
      created_at: new Date().toISOString(),
      meta_json: input.meta ? JSON.stringify(input.meta) : null,
    }
    this.db
      .prepare(
        `INSERT INTO nodes (id, parent_id, role, content, provider, model, created_at, meta_json)
         VALUES (@id, @parent_id, @role, @content, @provider, @model, @created_at, @meta_json)`,
      )
      .run(node)
    return toNode(node)
  }

  get(id: string): StoryNode | undefined {
    const row = this.db.prepare('SELECT * FROM nodes WHERE id = ?').get(id) as NodeRow | undefined
    return row ? toNode(row) : undefined
  }

  /**
   * Root-first path to a node. This is the ONLY way context is assembled, and
   * the reason branches cannot bleed: the walk only ever moves toward the root.
   */
  pathToRoot(nodeId: string): StoryNode[] {
    const path: StoryNode[] = []
    const seen = new Set<string>()
    let cursor: string | null = nodeId

    while (cursor) {
      if (seen.has(cursor)) break // defensive: a cycle would otherwise hang the app
      seen.add(cursor)
      const node: StoryNode | undefined = this.get(cursor)
      if (!node) break
      path.push(node)
      cursor = node.parentId
    }

    return path.reverse()
  }

  children(nodeId: string | null): StoryNode[] {
    const rows = (
      nodeId === null
        ? this.db.prepare('SELECT * FROM nodes WHERE parent_id IS NULL ORDER BY created_at')
        : this.db.prepare('SELECT * FROM nodes WHERE parent_id = ? ORDER BY created_at')
    ).all(...(nodeId === null ? [] : [nodeId])) as NodeRow[]
    return rows.map(toNode)
  }

  /** Siblings of a node, i.e. the alternatives produced by Retry. */
  siblings(nodeId: string): StoryNode[] {
    const node = this.get(nodeId)
    if (!node) return []
    return this.children(node.parentId).filter((n) => n.id !== nodeId)
  }

  countNodes(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM nodes').get() as { n: number }
    return row.n
  }

  // ── branches ──────────────────────────────────────────────────────────

  createBranch(input: { name: string; headNodeId: string | null; gitBranch: string }): Branch {
    const row: BranchRow = {
      id: randomUUID(),
      name: input.name,
      head_node_id: input.headNodeId,
      git_branch: input.gitBranch,
      created_at: new Date().toISOString(),
    }
    this.db
      .prepare(
        `INSERT INTO branches (id, name, head_node_id, git_branch, created_at)
         VALUES (@id, @name, @head_node_id, @git_branch, @created_at)`,
      )
      .run(row)
    return toBranch(row)
  }

  branches(): Branch[] {
    const rows = this.db.prepare('SELECT * FROM branches ORDER BY created_at').all() as BranchRow[]
    return rows.map(toBranch)
  }

  getBranch(id: string): Branch | undefined {
    const row = this.db.prepare('SELECT * FROM branches WHERE id = ?').get(id) as BranchRow | undefined
    return row ? toBranch(row) : undefined
  }

  setHead(branchId: string, nodeId: string | null): void {
    this.db.prepare('UPDATE branches SET head_node_id = ? WHERE id = ?').run(nodeId, branchId)
  }

  renameBranch(branchId: string, name: string): void {
    this.db.prepare('UPDATE branches SET name = ? WHERE id = ?').run(name, branchId)
  }
}
