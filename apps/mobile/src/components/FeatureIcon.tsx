import React from "react";
import type { SvgProps } from "react-native-svg";
import BudgetIcon from "../../assets/icons/budget.svg";
import CalendarIcon from "../../assets/icons/calendar.svg";
import DashboardIcon from "../../assets/icons/dashboard.svg";
import ExpenseIcon from "../../assets/icons/expense.svg";
import FamilyIcon from "../../assets/icons/family.svg";
import GoalIcon from "../../assets/icons/goal.svg";
import ReminderIcon from "../../assets/icons/reminder.svg";
import ReportIcon from "../../assets/icons/report.svg";
import SecurityIcon from "../../assets/icons/security.svg";
import SettingsIcon from "../../assets/icons/settings.svg";
import SyncIcon from "../../assets/icons/sync.svg";
import WalletIcon from "../../assets/icons/wallet.svg";

export type FeatureIconName =
  | "budget"
  | "calendar"
  | "dashboard"
  | "expense"
  | "family"
  | "goal"
  | "reminder"
  | "report"
  | "security"
  | "settings"
  | "sync"
  | "wallet";

const ICON_MAP: Record<FeatureIconName, React.FC<SvgProps>> = {
  budget: BudgetIcon,
  calendar: CalendarIcon,
  dashboard: DashboardIcon,
  expense: ExpenseIcon,
  family: FamilyIcon,
  goal: GoalIcon,
  reminder: ReminderIcon,
  report: ReportIcon,
  security: SecurityIcon,
  settings: SettingsIcon,
  sync: SyncIcon,
  wallet: WalletIcon,
};

interface FeatureIconProps {
  name: FeatureIconName;
  size?: number;
  color?: string;
}

export function FeatureIcon({ name, size = 20, color = "#0B4F9C" }: FeatureIconProps) {
  const Icon = ICON_MAP[name];
  return <Icon width={size} height={size} color={color} stroke={color} />;
}
