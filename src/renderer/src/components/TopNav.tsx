import { BookOpen, Compass, FolderOpen, Lock, Microscope, Settings, Sparkles } from 'lucide-react';
import type { AgeLevel } from '@shared/types';
import { useI18n } from '../i18n/I18nContext';

export type AppTab = 'live' | 'notebook' | 'quests';

export interface TopNavProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  ageLevel: AgeLevel;
  onAgeLevelChange: (level: AgeLevel) => void;
  workspaceName: string;
  pinEnabled: boolean;
  onChooseFolder: () => void;
  onOpenSettings: () => void;
}

const NAV_TABS: Array<{
  id: AppTab;
  labelKey: 'nav.live' | 'nav.notebook' | 'nav.quests';
  icon: typeof Microscope;
}> = [
  { id: 'live', labelKey: 'nav.live', icon: Microscope },
  { id: 'notebook', labelKey: 'nav.notebook', icon: BookOpen },
  { id: 'quests', labelKey: 'nav.quests', icon: Compass }
];

const AGE_LEVELS: Array<{
  id: AgeLevel;
  nameKey: 'age.explorer.name' | 'age.investigator.name' | 'age.scientist.name';
  rangeKey: 'age.explorer.range' | 'age.investigator.range' | 'age.scientist.range';
}> = [
  { id: '6-9', nameKey: 'age.explorer.name', rangeKey: 'age.explorer.range' },
  { id: '10-13', nameKey: 'age.investigator.name', rangeKey: 'age.investigator.range' },
  { id: '14+', nameKey: 'age.scientist.name', rangeKey: 'age.scientist.range' }
];

export function TopNav({
  activeTab,
  onTabChange,
  ageLevel,
  onAgeLevelChange,
  workspaceName,
  pinEnabled,
  onChooseFolder,
  onOpenSettings
}: TopNavProps) {
  const { t } = useI18n();

  return (
    <header className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-lab-border bg-lab-surface px-3 shadow-sm xl:gap-3 xl:px-4">
      {/* Start: Brand + 3 primary view tabs */}
      <div className="flex min-w-0 items-center gap-2.5 xl:gap-4">
        <div className="flex shrink-0 items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-lab-teal to-lab-indigo text-white shadow-sm">
            <Microscope className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="hidden leading-tight xl:block">
            <div className="text-sm font-bold tracking-tight text-slate-900">{t('app.brand')}</div>
            <div className="flex items-center gap-1 text-[10px] font-medium text-lab-teal">
              <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
              {t('app.tagline')}
            </div>
          </div>
        </div>

        <nav className="flex items-center gap-1 rounded-xl bg-slate-100 p-1" aria-label={t('nav.mainAriaLabel')}>
          {NAV_TABS.map(({ id, labelKey, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onTabChange(id)}
                aria-current={active ? 'page' : undefined}
                className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-sm font-semibold transition-colors xl:px-3 ${
                  active
                    ? 'bg-white text-lab-teal shadow-sm'
                    : 'text-slate-600 hover:bg-white/60 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t(labelKey)}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* End: Age switcher, Folder badge, Settings */}
      <div className="flex shrink-0 items-center gap-1.5 xl:gap-2">
        <div
          className="flex items-center rounded-xl border border-lab-border bg-slate-50 p-0.5"
          role="group"
          aria-label={t('age.groupLabel')}
        >
          {AGE_LEVELS.map(({ id, nameKey, rangeKey }) => {
            const active = ageLevel === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onAgeLevelChange(id)}
                aria-pressed={active}
                className={`whitespace-nowrap rounded-lg px-2 py-1 text-xs font-semibold transition-colors xl:px-2.5 ${
                  active
                    ? 'bg-lab-indigo text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t(nameKey)}{' '}
                <span className={active ? 'text-indigo-100' : 'text-slate-400'}>
                  {t(rangeKey)}
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onChooseFolder}
          title={pinEnabled ? t('nav.folderTooltipPin') : t('nav.folderTooltip')}
          className="flex max-w-[110px] items-center gap-1.5 rounded-xl border border-lab-border bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:border-lab-teal hover:bg-teal-50 hover:text-lab-teal xl:max-w-[160px]"
        >
          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-lab-amber" aria-hidden="true" />
          <span className="truncate">{workspaceName || t('app.brand')}</span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label={pinEnabled ? t('nav.settingsPinProtected') : t('nav.settings')}
          data-pin-locked={pinEnabled ? 'true' : 'false'}
          className="relative flex h-9 items-center gap-1.5 rounded-xl border border-lab-border bg-white px-2.5 text-xs font-semibold text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50"
        >
          <Settings className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="hidden xl:inline">{t('nav.settings')}</span>
          {pinEnabled && (
            <span
              className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-amber-100 text-amber-700"
              title={t('nav.pinLockEnabled')}
            >
              <Lock className="h-2.5 w-2.5" aria-hidden="true" />
            </span>
          )}
        </button>
      </div>
    </header>
  );
}
