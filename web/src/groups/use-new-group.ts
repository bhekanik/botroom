import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useWorkspace } from '@/workspace-context';
import { errorMessage, groupActions, mentioned } from '@/data';
import { otherPeople, ownsBot, rosterBots } from '@/sharing';

const toggled = (list: string[], id: string) =>
  list.includes(id) ? list.filter((other) => other !== id) : [...list, id];

export function useNewGroup() {
  const { state, openGroup } = useWorkspace();
  const client = useQueryClient();
  const people = otherPeople(state);
  const bots = rosterBots(state);
  const [chosenPeople, setPeople] = useState<string[]>([]);
  const [chosenBots, setBots] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [keep, setKeep] = useState(false);
  const [text, setText] = useState('');
  const [phase, setPhase] = useState<'writing' | 'creating'>('writing');
  const [problem, setProblem] = useState('');
  const busy = phase === 'creating';
  const personName = (key: string) => people.find((p) => p.key === key)?.name ?? 'Someone';
  const bot = (id: string) => bots.find((b) => b.id === id);
  const botName = (id: string) => bot(id)?.name;
  const newlyShared = (id: string) => {
    const chosen = bot(id);
    if (!chosen || !ownsBot(state, chosen)) return false;
    const sharedWith = new Set(chosen.access?.sharedWith.map((person) => person.key));
    return !chosenPeople.every((person) => sharedWith.has(person));
  };
  const ready = chosenPeople.length > 0 && chosenBots.length > 0;
  const to = chosenBots.length === 1 ? chosenBots : [];

  const create = async () => {
    const content = text.trim();
    if (!ready || !content || busy) return;
    setPhase('creating');
    setProblem('');
    try {
      const named = chosenBots.map((id) => ({ id, name: botName(id) ?? '' }));
      const created = await groupActions.create({
        name: name.trim(),
        people: chosenPeople,
        botIds: chosenBots,
        persistent: keep,
        message: { content, addressed: [...new Set([...to, ...mentioned(content, named)])] },
      });
      await client.invalidateQueries({ queryKey: ['state'] });
      openGroup(created.id);
    } catch (error) {
      setProblem(errorMessage(error));
      setPhase('writing');
    }
  };

  return {
    people,
    bots,
    chosenPeople,
    chosenBots,
    togglePerson: (key: string) => setPeople(toggled(chosenPeople, key)),
    toggleBot: (id: string) => setBots(toggled(chosenBots, id)),
    personName,
    botName,
    newlySharedBots: chosenBots.filter(newlyShared),
    name,
    setName,
    keep,
    setKeep,
    text,
    setText,
    busy,
    problem,
    ready,
    to,
    create,
  };
}

export type NewGroupState = ReturnType<typeof useNewGroup>;
