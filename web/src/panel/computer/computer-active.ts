import type { BotComputer } from '@/data';

export function computerActive(computer: BotComputer | undefined): boolean {
  return !!computer && (computer.inUse || !!computer.needsYou || computer.controlledBy === 'you');
}
