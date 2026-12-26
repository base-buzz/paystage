// Minimal shim for the value exports hookAggregator.ts and hook-protocol.ts use from
// Qwen's hooks/types.ts. TypeScript type-only imports are stripped by Node. The enum values
// mirror Qwen's types.ts; the output classes implement just the getters the differential
// reads for PreToolUse.
export const HookEventName = {
  PreToolUse: 'PreToolUse',
  PostToolUse: 'PostToolUse',
  PostToolUseFailure: 'PostToolUseFailure',
  PostToolBatch: 'PostToolBatch',
  Notification: 'Notification',
  UserPromptSubmit: 'UserPromptSubmit',
  UserPromptExpansion: 'UserPromptExpansion',
  SessionStart: 'SessionStart',
  Stop: 'Stop',
  MessageDisplay: 'MessageDisplay',
  SubagentStart: 'SubagentStart',
  SubagentStop: 'SubagentStop',
  PreCompact: 'PreCompact',
  PostCompact: 'PostCompact',
  SessionEnd: 'SessionEnd',
  SessionDelete: 'SessionDelete',
  PermissionRequest: 'PermissionRequest',
  PermissionDenied: 'PermissionDenied',
  StopFailure: 'StopFailure',
  TodoCreated: 'TodoCreated',
  TodoCompleted: 'TodoCompleted',
  InstructionsLoaded: 'InstructionsLoaded',
  FileChanged: 'FileChanged',
};

export const HookType = {
  Command: 'command',
  Http: 'http',
  Function: 'function',
  Prompt: 'prompt',
};

export class DefaultHookOutput {
  constructor(data = {}) {
    Object.assign(this, data);
  }
  isBlockingDecision() {
    return this.decision === 'block' || this.decision === 'deny';
  }
}

export class PreToolUseHookOutput extends DefaultHookOutput {
  getPermissionDecision() {
    const decision = this.hookSpecificOutput?.permissionDecision;
    if (decision === 'allow' || decision === 'deny' || decision === 'ask') return decision;
    if (this.decision === 'allow' || this.decision === 'approve') return 'allow';
    if (this.decision === 'deny' || this.decision === 'block') return 'deny';
    if (this.decision === 'ask') return 'ask';
    return undefined;
  }
  getPermissionDecisionReason() {
    const reason = this.hookSpecificOutput?.permissionDecisionReason;
    return typeof reason === 'string' ? reason : this.reason;
  }
  isDenied() {
    return this.getPermissionDecision() === 'deny';
  }
  isAsk() {
    return this.getPermissionDecision() === 'ask';
  }
  isAllowed() {
    return this.getPermissionDecision() === 'allow';
  }
}

export class PostToolUseHookOutput extends DefaultHookOutput {}
export class PostToolUseFailureHookOutput extends DefaultHookOutput {}
export class UserPromptExpansionHookOutput extends DefaultHookOutput {}
export class PostToolBatchHookOutput extends DefaultHookOutput {}
export class StopHookOutput extends DefaultHookOutput {}
export class PermissionRequestHookOutput extends DefaultHookOutput {}
export class PostToolUseOutput extends DefaultHookOutput {}

export function isToolArtifactLike() {
  return false;
}
export function toUpdatedToolInput(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}
export function toUpdatedToolOutput(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}
