import type { ActivityState } from './activity';
import type { EngineState } from './engine/BotFaceEngine';
import type { Expression } from './engine/eyes';

export type ActivityPose = { engine: EngineState; expression: Expression };

export const ACTIVITY_POSE: Record<ActivityState, ActivityPose> = {
  idle: { engine: 'idle', expression: 'rest' },
  thinking: { engine: 'thinking', expression: 'up' },
  writing: { engine: 'writing', expression: 'down' },
  working: { engine: 'working', expression: 'focus' },
  waiting: { engine: 'loading', expression: 'bored' },
  'needs-you': { engine: 'listening', expression: 'plead' },
  done: { engine: 'happy', expression: 'happy' },
  failed: { engine: 'sad', expression: 'sad' },
  offline: { engine: 'powering-down', expression: 'closed' },
  dreaming: { engine: 'sleeping', expression: 'asleep' },
};

export const DONE_MS = 1800;

export const GREET_MS = 1100;
