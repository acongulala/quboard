import type { Db } from "../db.ts";
import type { FullBlock, Rpc } from "../rpc.ts";

/**
 * A module turns raw blocks into its own tables. The core calls these inside the same
 * database transaction that stores the blocks, so a module can never get out of step.
 * The QMS v2 marketplace will be another implementation of this interface.
 */
export interface Module {
  name: string;
  /** (Re)build in-memory state from the database. Runs at start, after reorgs and after errors. */
  load(db: Db): Promise<void>;
  /** Network reads needed before the transaction opens. */
  prepare(blocks: FullBlock[], rpc: Rpc): Promise<void>;
  apply(db: Db, blocks: FullBlock[]): Promise<void>;
  /** Drop everything above `ancestor`. Runs before the core deletes its own rows. */
  rollback(db: Db, ancestor: number): Promise<void>;
}
