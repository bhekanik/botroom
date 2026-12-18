export type ToolWaitGate = {
  toolStarted: (speaking: boolean) => void;
  toolFinished: () => boolean;
  responseCreated: () => void;
  allowOutput: () => boolean;
  finishResponse: () => { suppressed: boolean };
  resetOnBargeIn: () => void;
  resetAll: () => void;
  hasActiveTool: () => boolean;
};

export function createToolWaitGate(suppressRepeatedFillers: boolean): ToolWaitGate {
  let activeToolCalls = 0;
  let spokenCount = 0;
  let countedCurrent = false;
  let suppressing = false;

  const resetSpeech = (): void => {
    spokenCount = 0;
    countedCurrent = false;
    suppressing = false;
  };

  return {
    toolStarted(speaking: boolean) {
      if (activeToolCalls === 0) {
        spokenCount = speaking ? 1 : 0;
        countedCurrent = speaking;
      }
      activeToolCalls += 1;
    },
    toolFinished() {
      activeToolCalls = Math.max(0, activeToolCalls - 1);
      if (activeToolCalls === 0) {
        spokenCount = 0;
        countedCurrent = false;
        return true;
      }
      return false;
    },
    responseCreated() {
      suppressing = false;
      countedCurrent = false;
    },
    allowOutput() {
      if (suppressing) return false;
      if (suppressRepeatedFillers && activeToolCalls > 0 && !countedCurrent) {
        if (spokenCount >= 1) {
          suppressing = true;
          return false;
        }
        spokenCount += 1;
        countedCurrent = true;
      }
      return true;
    },
    finishResponse() {
      const wasSuppressed = suppressing;
      suppressing = false;
      countedCurrent = false;
      return { suppressed: wasSuppressed };
    },
    resetOnBargeIn() {
      resetSpeech();
    },
    resetAll() {
      activeToolCalls = 0;
      resetSpeech();
    },
    hasActiveTool() {
      return activeToolCalls > 0;
    },
  };
}
