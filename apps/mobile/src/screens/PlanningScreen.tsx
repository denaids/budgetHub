import type { Workspace } from "@budget-hub/shared";
import React from "react";
import { BudgetScreen } from "./BudgetScreen";

/**
 * @deprecated Digantikan oleh `BudgetScreen` (SQLite v2 multi-workspace).
 */
export function PlanningScreen(props: {
  workspace: Workspace;
  refreshTrigger: number;
  onDataChanged: () => void;
}) {
  return <BudgetScreen {...props} />;
}
