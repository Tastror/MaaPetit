import { SwitchTrack } from '@/components/ui/SwitchTrack';
import { autoWords } from '../locales/auto';
import { validTiming } from '../services/automation';
import { useStory } from '../store';

export function AutoSettings() {
  const { automatic, timing, busy, configureAuto, phase } = useStory();
  const t = autoWords();
  return (
    <section className="space-y-2 rounded-xl border border-border bg-bg-secondary px-4 py-3 text-sm">
      <label className="flex cursor-pointer items-center justify-between font-medium">
        {t.automatic}
        <input type="checkbox" className="peer sr-only" checked={automatic} disabled={busy || phase !== 'idle'}
          onChange={event => configureAuto(event.target.checked, timing)} />
        <SwitchTrack checked={automatic} />
      </label>
      {automatic && <>
        <div className="grid grid-cols-[minmax(0,1.4fr)_1fr_1fr] items-center gap-2">
          <span className="text-xs text-text-secondary">{t.seconds}</span>
          <span className="text-xs text-text-secondary">{t.min}</span>
          <span className="text-xs text-text-secondary">{t.max}</span>
          {(['solo', 'free'] as const).map(stage => (
            <div className="contents" key={stage}>
              <span>{t[stage]}</span>
              {([0, 1] as const).map(index => (
                <input key={index} className="mp-input mp-control-sm min-w-0 w-full tabular-nums"
                  type="number" min={0.5} max={60} step={0.1} disabled={busy}
                  aria-label={t[stage] + ' ' + (index ? t.max : t.min)}
                  value={Number.isNaN(timing[stage][index]) ? '' : timing[stage][index]}
                  onChange={event => {
                    const range = [...timing[stage]] as [number, number];
                    range[index] = event.target.valueAsNumber;
                    configureAuto(true, { ...timing, [stage]: range });
                  }} />
              ))}
            </div>
          ))}
        </div>
        <p className="text-xs leading-5 text-text-secondary">{t.range}</p>
        {!validTiming(timing) && <p role="alert" className="text-xs text-warning">{t.invalid}</p>}
      </>}
    </section>
  );
}
