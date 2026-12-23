import { useTranslation } from 'react-i18next';
import { BookOpenText } from 'lucide-react';
import { MiniGameOption } from '@/components/ui/MiniGameOption';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { PromptCard } from './components/PromptCard';
import { StoryEditor } from './components/StoryEditor';
import { SessionControls, SessionFooter } from './components/SessionControls';
import { storyWords } from './locales';
import { autoWords } from './locales/auto';
import { useStory } from './store';

export function StoryAuctionPanel() {
  useTranslation();
  const words = storyWords();
  const phase = useStory(state => state.phase);
  const automatic = useStory(state => state.automatic);
  const autoStage = useStory(state => state.autoStage);
  const review = useStory(state => state.phase === 'paused' && state.pending);
  const status = review ? autoWords().pending : automatic && phase === 'running' ? autoWords()[autoStage]
    : automatic && phase === 'done' ? autoWords().done : words[phase];
  const error = useStory(state => state.error);
  const cursor = useStory(state => state.cursor);
  const total = useStory(state => state.lines.length);
  return (
    <MiniGameOption
      title={words.title}
      summary={words.summary}
      icon={BookOpenText}
      status={total > 0 && (
        <StatusBadge tone={phase === 'running' ? 'accent' : 'neutral'} dot={phase === 'running'}>
          {phase === 'idle' ? words.stories : status} · {phase !== 'idle' && `${cursor} / `}{total}
        </StatusBadge>
      )}
      footer={<SessionFooter words={words} />}
    >
      <div className="space-y-4 text-text-primary">
        {!review && <p className="text-sm leading-5 text-text-secondary">{automatic ? autoWords().intro : words.intro}</p>}
        {phase === 'idle' && (
          <>
            <PromptCard words={words} />
            <StoryEditor words={words} />
          </>
        )}
        <SessionControls words={words} />
        {!review && <p className="text-xs leading-5 text-text-secondary">{automatic ? autoWords().warning : words.warning}</p>}
        {error && <p role="alert" className="text-sm text-warning">{words[error]}</p>}
      </div>
    </MiniGameOption>
  );
}
