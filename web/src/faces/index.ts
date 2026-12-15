export { ACTIVITY_STATES, strongest, type Activity, type ActivityState } from './activity';
export { botAccentVars } from './bot-accent';
export { BotFace } from './BotFace';
export { BODY_SHAPES, BODY_YAWS } from './engine/bodies';
export { ringAtYaw, ringPath } from './engine/body-path';
export { BotFaceEngine, type BotFaceEngineHandle } from './engine/BotFaceEngine';
export {
  faceClock,
  usePrefersReducedMotion,
  type FaceClock,
  type FaceTicket,
} from './engine/clock';
export { EYES, FACE_BOX, FACE_CENTRE, type Expression, type Ring } from './engine/eyes';
export { PERFORMING } from './engine/performance';
export { PORTRAIT_SCALE } from './engine/resident-shape';
export { useDocumentTheme } from './use-document-theme';
export {
  BODIES,
  COLORS,
  COLOR_HEX,
  COLOR_HEX_LIGHT,
  EYE_COLOR,
  EYE_STYLES,
  FaceSchema,
  fnv1a,
  seededFace,
  seededFaces,
  type ColorId,
  type FaceSpec,
} from './face-spec';
