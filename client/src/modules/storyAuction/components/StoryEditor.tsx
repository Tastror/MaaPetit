import { Button } from '@/components/ui/Button';
import type { StoryWords } from '../locales';
import { useStory } from '../store';

export function StoryEditor({ words }: { words: StoryWords }) {
  const { draft, lines, edit, busy } = useStory();
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <label htmlFor="story-list" className="text-sm font-medium">
          {words.stories} <span className="ml-1 tabular-nums text-accent">{lines.length}</span>
        </label>
        <Button size="sm" disabled={!draft || busy} onClick={() => edit('')}>{words.clear}</Button>
      </div>
      <textarea id="story-list" rows={6} spellCheck={false} autoComplete="off"
        className="mp-input block w-full resize-y text-sm leading-6" placeholder={words.placeholder}
        value={draft} disabled={busy} onChange={event => edit(event.target.value)} />
    </div>
  );
}
