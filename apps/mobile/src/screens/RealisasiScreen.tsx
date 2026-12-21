import type { Workspace } from "@budget-hub/shared";
import React from "react";
import type { V2TransactionRich } from "../db/repositories";
import { ActivityScreen } from "./ActivityScreen";

/**
 * @deprecated Digantikan oleh `ActivityScreen` + `TransactionComposerModal` (SQLite v2).
 */
export function RealisasiScreen(props: {
  workspace: Workspace;
  refreshTrigger: number;
  onAddTransaction: () => void;
  onEditTransaction: (tx: V2TransactionRich) => void;
  onDataChanged: () => void;
}) {
  return <ActivityScreen {...props} />;
}
