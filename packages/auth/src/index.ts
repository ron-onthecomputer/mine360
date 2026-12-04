// @mine360/auth — session, permissions, route guards, login and the wrong-workspace screen.
export { hasPermission, filterByPermission } from "./permissions";
export { SessionProvider } from "./session-provider";
export {
  resetSessionForTests,
  useMarkSignedIn,
  useMe,
  usePermission,
  useSession,
  useSessionStore,
  useSignOut,
  type SessionStatus,
} from "./session";
export {
  FullPageStatus,
  PermissionRoute,
  ProtectedRoute,
  RequirePermission,
  WrongWorkspace,
  type GuardedNavItem,
  type RequirePermissionProps,
} from "./components";
export { LoginPage, type LoginPageProps } from "./login-page";
export { ROLE_LABELS, WORKSPACES, workspaceForRole, type Workspace, type WorkspaceId } from "./workspaces";
export { AccountsPanel } from "./team/accounts-panel";
export { CHAT_POLL_MS, ChatPanel } from "./team/chat-panel";
export { CORRECTION_FIELD_LABELS, formatCorrectionValue } from "./records/correction-format";
export {
  CorrectionDecisionBadge,
  CorrectionsPanel,
  RequestCorrectionDialog,
  type CorrectableField,
  type CorrectionsPanelProps,
  type RequestCorrectionDialogProps,
} from "./records/corrections";
export { EquipmentDrawer, type EquipmentDrawerProps } from "./records/equipment-drawer";
export { NewProfileForm, type NewProfileFormProps } from "./records/operating-figures";
export { ProfileFigures } from "./records/profile-figures";
export { RegisterEquipmentDialog, type RegisterEquipmentDialogProps } from "./records/register-equipment";
export { CashRequestCard } from "./records/cash/cash-request-card";
export { OPEN_FOR_RECEIPTS } from "./records/cash/open-for-receipts";
export { ReceiptUploadFormCard } from "./records/cash/receipt-upload-form";
