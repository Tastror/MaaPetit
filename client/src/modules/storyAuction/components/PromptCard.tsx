import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { storyPrompt } from '../prompt';
import type { StoryWords } from '../locales';

export function PromptCard({ words }: { words: StoryWords }) {
  const [result, setResult] = useState<'copied' | 'copyError'>();
  useEffect(() => {
    if (result !== 'copied') return;
    const timer = window.setTimeout(() => setResult(undefined), 2000);
    return () => window.clearTimeout(timer);
  }, [result]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(storyPrompt);
      setResult('copied');
    } catch {
      setResult('copyError');
    }
  }

  return (
    <div className="rounded-xl border border-border bg-bg-secondary px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <details className="min-w-0 flex-1">
          <summary className="cursor-pointer text-sm font-medium text-text-primary">{words.prompt}</summary>
          <p className="mt-2 whitespace-pre-line select-text text-xs leading-5 text-text-secondary">{storyPrompt}</p>
        </details>
        <Button variant="secondary" size="sm" aria-live="polite" icon={result === 'copied' ? <Check size={14} /> : <Copy size={14} />} onClick={copy}>
          {result === 'copied' ? words.copied : words.copyPrompt}
        </Button>
      </div>
      <p className="text-xs text-text-secondary">{words.promptHint}</p>
      {result === 'copyError' && <p role="alert" className="text-xs text-warning">{words.copyError}</p>}
    </div>
  );
}
