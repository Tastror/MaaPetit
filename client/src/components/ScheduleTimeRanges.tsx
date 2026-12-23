import { Plus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { SchedulePolicy } from '@/types/interface';
import { SelectDropdown } from './ui/SelectDropdown';

const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const minutes = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));
type Ranges = Pick<SchedulePolicy, 'times' | 'endTimes'>;

export type RangeEdit =
  | { type: 'add' | 'remove'; start: string }
  | { type: 'move'; start: string; to: string }
  | { type: 'end'; start: string; end?: string };

// Reapply only local changes to the latest slots. A remote deletion wins over
// edits to that slot, and moving a start carries its current cutoff with it.
export function applyRangeEdits(ranges: Ranges, edits: RangeEdit[]): Ranges {
  const times = [...ranges.times];
  const ends = { ...ranges.endTimes };
  for (const edit of edits) {
    const { start } = edit;
    const index = times.indexOf(start);
    if (edit.type === 'add') {
      if (index < 0) times.push(start);
      continue;
    }
    if (index < 0) continue;
    if (edit.type === 'end') {
      if (edit.end) ends[start] = edit.end;
      else delete ends[start];
    } else if (edit.type === 'move') {
      if (times.includes(edit.to) || ends[start] === edit.to) continue;
      times[index] = edit.to;
      if (ends[start]) ends[edit.to] = ends[start];
      delete ends[start];
    } else {
      times.splice(index, 1);
      delete ends[start];
    }
  }
  return { times, endTimes: Object.keys(ends).length ? ends : undefined };
}

function TimePicker({ time, label, disabled, onChange, onRemove }: {
  time: string;
  label: string;
  disabled: (value: string) => boolean;
  onChange: (value: string) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const [hour, minute] = time.split(':');
  const segment = (unit: string, value: string, values: string[], format: (v: string) => string) => (
    <SelectDropdown
      ariaLabel={label + ' ' + unit}
      value={value}
      compactTrigger={{ content: value }}
      options={values.map((v) => ({ value: v, label: v, disabled: v !== value && disabled(format(v)) }))}
      minMenuWidth={80}
      maxMenuHeight={224}
      onChange={(v) => onChange(format(v))}
    />
  );
  return (
    <div role="group" aria-label={label + ' ' + time} className="mp-time-picker">
      {segment(t('schedule.hour'), hour, hours, (v) => v + ':' + minute)}
      <span aria-hidden>:</span>
      {segment(t('schedule.minute'), minute, minutes, (v) => hour + ':' + v)}
      <button
        type="button"
        className="mp-chip-close grid size-6 place-items-center rounded-md text-text-muted hover:bg-bg-hover hover:text-text-primary"
        onClick={onRemove}
        aria-label={t('common.delete') + ' ' + time}
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}

export function ScheduleTimeRanges({ times, endTimes, onChange }: Ranges & {
  onChange: (edit: RangeEdit) => void;
}) {
  const { t } = useTranslation();
  const taken = new Set(times);
  const addTime = () => {
    // Prefer whole hours starting at 08:00, then fill unused minutes.
    for (const minute of minutes) {
      for (let i = 0; i < 24; i++) {
        const time = hours[(8 + i) % 24] + ':' + minute;
        if (!taken.has(time)) {
          onChange({ type: 'add', start: time });
          return;
        }
      }
    }
  };

  return (
    <>
      {times.map((start, index) => {
        const end = endTimes?.[start];
        const addEnd = () => {
          const [hour, minute] = start.split(':');
          const end = hours[(Number(hour) + 1) % 24] + ':' + minute;
          onChange({ type: 'end', start, end });
        };
        return (
          <div key={index} className="border-t border-border py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="mp-s-label">{t('schedule.startTime')}</span>
              <TimePicker
                time={start}
                label={t('schedule.startTime')}
                disabled={(value) => taken.has(value) || value === end}
                onChange={(to) => onChange({ type: 'move', start, to })}
                onRemove={() => onChange({ type: 'remove', start })}
              />
            </div>
            {end ? (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <span className="mp-s-label">{t('schedule.endTime')}</span>
                <div className="flex items-center gap-2">
                  {end < start && <span className="text-xs text-accent">{t('schedule.nextDay')}</span>}
                  <TimePicker
                    time={end}
                    label={t('schedule.endTime')}
                    disabled={(value) => value === start}
                    onChange={(end) => onChange({ type: 'end', start, end })}
                    onRemove={() => onChange({ type: 'end', start })}
                  />
                </div>
              </div>
            ) : (
              <div className="mt-1 flex justify-end">
                <button type="button" onClick={addEnd} className="mp-btn mp-btn-sm mp-btn-ghost">
                  <Plus className="size-3.5" />{t('schedule.addEndTime')}
                </button>
              </div>
            )}
          </div>
        );
      })}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
        <p className="mp-s-desc">{t('schedule.localTimeHint')}</p>
        <button type="button" onClick={addTime} disabled={taken.size >= 1440} className="mp-btn mp-btn-sm">
          <Plus className="size-3.5" />{t('schedule.addTime')}
        </button>
      </div>
      {endTimes && <p className="mp-s-desc mt-2">{t('schedule.endTimeHint')}</p>}
    </>
  );
}
