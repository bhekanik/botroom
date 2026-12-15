export type AutonomyCase = {
  id: string;
  group: string;
  title: string;
  proves: string;
  setup: string;
  trigger: string;
  prompt: string;
  expectTools: string[];
  forbidTools: string[];
  pass: string;
  fail: string;
  runnable: boolean;
  proof?: string;
  unsafe?: boolean;
};
