import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { SelectField, type FieldOption } from '@/forms';
import { pickOption } from '../workspace/pick-option';

function Picker({ options, placeholder }: { options: FieldOption[]; placeholder?: string }) {
  const [value, setValue] = useState('');
  return (
    <>
      <label htmlFor="picker">Bot</label>
      <SelectField
        id="picker"
        value={value}
        onChange={setValue}
        options={options}
        {...(placeholder ? { placeholder } : {})}
      />
      <output aria-label="Chosen">{value || 'nothing'}</output>
    </>
  );
}

const chosen = () => screen.getByLabelText('Chosen').textContent;

it('shows an empty-value option by its label and returns to it', async () => {
  render(
    <Picker
      options={[
        { value: '', label: 'Last active bot' },
        { value: 'ada', label: 'Ada' },
      ]}
    />,
  );
  const trigger = screen.getByRole('combobox', { name: 'Bot' });
  expect(trigger.textContent).toBe('Last active bot');
  await pickOption(trigger, 'Ada');
  expect(chosen()).toBe('ada');
  expect(trigger.textContent).toContain('Ada');
  await pickOption(trigger, 'Last active bot');
  expect(chosen()).toBe('nothing');
  expect(trigger.textContent).toContain('Last active bot');
});

it('shows the placeholder until a choice is made and skips disabled options', async () => {
  render(
    <Picker
      placeholder="Choose a bot"
      options={[
        { value: 'ada', label: 'Ada' },
        { value: 'sam', label: 'Sam', disabled: true },
      ]}
    />,
  );
  const trigger = screen.getByRole('combobox', { name: 'Bot' });
  expect(trigger.textContent).toContain('Choose a bot');
  fireEvent.click(trigger);
  const sam = await screen.findByRole('option', { name: 'Sam' });
  expect(sam.getAttribute('aria-disabled')).toBe('true');
  fireEvent.pointerDown(sam, { pointerType: 'mouse' });
  fireEvent.click(sam);
  expect(chosen()).toBe('nothing');
  const ada = screen.getByRole('option', { name: 'Ada' });
  fireEvent.pointerDown(ada, { pointerType: 'mouse' });
  fireEvent.click(ada);
  expect(chosen()).toBe('ada');
  expect(trigger.textContent).toContain('Ada');
});
