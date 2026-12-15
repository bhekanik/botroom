import { useEffect, useMemo, useState } from 'react';
import { suggestBot } from '@/data';
import type { FaceSpec } from '@/faces';
import {
  findBotTemplate,
  type BotConnectionSuggestion,
  type BotTemplate,
} from '../../../contracts/display/bot-library';
import {
  composeBotInstructions,
  inferBotProfile,
  matchingLibraryTemplates,
  type InferredBotProfile,
} from '../../../contracts/display/bot-inference';
import { previewFace } from './create-bot';

type LiveSuggestion = {
  forName: string;
  roleSummary: string;
  tagline: string;
  focusOptions: readonly string[];
  defaultFocuses: readonly string[];
  instructions: string;
  recommendedConnections: readonly BotConnectionSuggestion[];
};

function useLiveBotSuggestion(trimmedName: string, enabled: boolean) {
  const [liveSuggestion, setLiveSuggestion] = useState<LiveSuggestion | null>(null);
  const [refining, setRefining] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setRefining(false);
      return;
    }
    const controller = new AbortController();
    const key = trimmedName.toLowerCase();
    setRefining(true);
    const timer = window.setTimeout(() => {
      void suggestBot(trimmedName, controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return;
          if (result.kind === 'domain' && result.source === 'model') {
            setLiveSuggestion({
              forName: key,
              roleSummary: result.roleSummary,
              tagline: result.tagline,
              focusOptions: result.focusOptions,
              defaultFocuses: result.defaultFocuses,
              instructions: result.instructions,
              recommendedConnections: result.recommendedConnections,
            });
          } else {
            setLiveSuggestion((prev) => (prev?.forName === key ? prev : null));
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!controller.signal.aborted) setRefining(false);
        });
    }, 350);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      setRefining(false);
    };
  }, [enabled, trimmedName]);

  return {
    liveSuggestion,
    refining,
    clearLiveSuggestion: () => {
      setLiveSuggestion(null);
      setRefining(false);
    },
  };
}

function resolveEffectiveInferred(
  inferred: InferredBotProfile,
  activeTemplate: BotTemplate | null,
  activeLive: LiveSuggestion | null,
): InferredBotProfile {
  if (activeTemplate) {
    return {
      ...inferred,
      kind: 'template',
      templateId: activeTemplate.id,
      roleSummary: activeTemplate.roleSummary,
      tagline: activeTemplate.tagline,
      focusOptions: activeTemplate.focusOptions,
      defaultFocuses: activeTemplate.defaultFocuses,
      recommendedConnections: activeTemplate.recommendedConnections,
    };
  }
  if (activeLive) {
    return {
      ...inferred,
      kind: 'domain',
      confidence: 'medium',
      templateId: null,
      roleSummary: activeLive.roleSummary,
      tagline: activeLive.tagline,
      focusOptions: activeLive.focusOptions,
      defaultFocuses: activeLive.defaultFocuses,
      instructions: activeLive.instructions,
      recommendedConnections: activeLive.recommendedConnections,
    };
  }
  return inferred;
}

function deriveDraftView({
  name,
  inferred,
  selectedTemplateId,
  ignoredInference,
  liveSuggestion,
  focusSelection,
  customFace,
}: {
  name: string;
  inferred: InferredBotProfile;
  selectedTemplateId: string | null;
  ignoredInference: boolean;
  liveSuggestion: LiveSuggestion | null;
  focusSelection: { key: string; items: string[] } | null;
  customFace: FaceSpec | null;
}) {
  const trimmedName = name.trim();
  const activeTemplate =
    (selectedTemplateId ? findBotTemplate(selectedTemplateId) : null) ??
    (!ignoredInference && inferred.templateId ? findBotTemplate(inferred.templateId) : null);
  const activeLive =
    !activeTemplate && !ignoredInference && liveSuggestion?.forName === trimmedName.toLowerCase()
      ? liveSuggestion
      : null;
  const effectiveInferred = resolveEffectiveInferred(inferred, activeTemplate, activeLive);
  const inferenceKey =
    activeTemplate?.id ?? `${effectiveInferred.kind}:${effectiveInferred.roleSummary}`;
  const selectedFocuses = ignoredInference
    ? []
    : focusSelection?.key === inferenceKey
      ? focusSelection.items
      : [...effectiveInferred.defaultFocuses];
  const seededFace = previewFace(name);
  const suggestedFace = ignoredInference
    ? null
    : (activeTemplate?.face ?? effectiveInferred.suggestedFace);
  return {
    trimmedName,
    activeTemplate,
    activeLive,
    effectiveInferred,
    inferenceKey,
    selectedFocuses,
    defaultFace: suggestedFace ?? seededFace,
    face: customFace ?? suggestedFace ?? seededFace,
  };
}

export function useBotDraft(existingNames: readonly string[], initialName = '') {
  const [name, setName] = useState(initialName);
  const [instructions, setInstructions] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [focusSelection, setFocusSelection] = useState<{ key: string; items: string[] } | null>(
    null,
  );
  const [ignoredInference, setIgnoredInference] = useState(false);
  const [customFace, setCustomFace] = useState<FaceSpec | null>(null);

  const inferred = useMemo(() => inferBotProfile(name, existingNames), [name, existingNames]);
  const matchingTemplates = useMemo(
    () => matchingLibraryTemplates(name, existingNames, 3),
    [name, existingNames],
  );
  const shouldRefineLive =
    !selectedTemplateId &&
    !ignoredInference &&
    !inferred.templateId &&
    inferred.kind === 'vague' &&
    name.trim().length >= 3;
  const { liveSuggestion, refining, clearLiveSuggestion } = useLiveBotSuggestion(
    name.trim(),
    shouldRefineLive,
  );
  const derived = deriveDraftView({
    name,
    inferred,
    selectedTemplateId,
    ignoredInference,
    liveSuggestion,
    focusSelection,
    customFace,
  });

  function reset(nextName = '') {
    setName(nextName);
    setInstructions('');
    setSelectedTemplateId(null);
    setFocusSelection(null);
    setIgnoredInference(false);
    setCustomFace(null);
    clearLiveSuggestion();
  }

  function changeName(next: string) {
    setName(next);
    setIgnoredInference(false);
    clearLiveSuggestion();
    const current = selectedTemplateId ? findBotTemplate(selectedTemplateId) : null;
    if (current && current.name.toLowerCase() !== next.trim().toLowerCase()) {
      setSelectedTemplateId(null);
    }
  }

  function pickTemplate(template: BotTemplate, keepName = false) {
    if (!keepName) setName(template.name);
    setSelectedTemplateId(template.id);
    setIgnoredInference(false);
    clearLiveSuggestion();
    setFocusSelection({ key: template.id, items: [...template.defaultFocuses] });
    setCustomFace(null);
  }

  function toggleFocus(option: string) {
    const next = derived.selectedFocuses.includes(option)
      ? derived.selectedFocuses.filter((item) => item !== option)
      : [...derived.selectedFocuses, option];
    setFocusSelection({ key: derived.inferenceKey, items: next });
  }

  function ignoreSuggestions() {
    setIgnoredInference(true);
    setSelectedTemplateId(null);
  }

  function generatedBrief() {
    return composeBotInstructions({
      name: derived.trimmedName || 'Assistant',
      ...(derived.activeLive
        ? { customInstructions: derived.activeLive.instructions }
        : { template: derived.activeTemplate }),
      selectedFocuses: derived.selectedFocuses,
      existingBotNames: existingNames,
    });
  }

  function instructionsForCreate() {
    return instructions.trim() || (derived.activeLive && !ignoredInference ? generatedBrief() : '');
  }

  return {
    name,
    trimmedName: derived.trimmedName,
    instructions,
    setInstructions,
    selectedTemplateId,
    activeTemplate: derived.activeTemplate,
    selectedFocuses: derived.selectedFocuses,
    ignoredInference,
    setIgnoredInference,
    effectiveInferred: derived.effectiveInferred,
    matchingTemplates,
    refining,
    face: derived.face,
    defaultFace: derived.defaultFace,
    setCustomFace,
    reset,
    changeName,
    pickTemplate,
    toggleFocus,
    ignoreSuggestions,
    generatedBrief,
    instructionsForCreate,
  };
}
