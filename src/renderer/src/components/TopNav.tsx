import { BookOpen, Compass, FolderOpen, Lock, Microscope, Settings, Sparkles } from 'lucide-react';
import type { AgeLevel } from '@shared/types';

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

const NAV_TABS: Array<{ id: AppTab; label: string; icon: typeof Microscope }> = [
  { id: 'live', label: 'Live Scope', icon: Microscope },
  { id: 'notebook', label: 'Field Notebook', icon: BookOpen },
  { id: 'quests', label: 'Science Quests', icon: Compass }
];

const AGE_LEVELS: Array<{ id: AgeLevel; name: string; range: string }> = [
  { id: '6-9', name: 'Explorer', range: '6–9' },
  { id: '10-13', name: 'Investigator', range: '10–13' },
  { id: '14+', name: 'Scientist', range: '14+' }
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
  return (
    <header className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-lab-border bg-lab-surface px-3 shadow-sm xl:gap-3 xl:px-4">
      {/* Left: Brand + 3 primary view tabs */}
      <div className="flex min-w-0 items-center gap-2.5 xl:gap-4">
        <div className="flex shrink-0 items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-lab-teal to-lab-indigo text-white shadow-sm">
            <Microscope className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="hidden leading-tight xl:block">
            <div className="text-sm font-bold tracking-tight text-slate-900">Max-Scope</div>
            <div className="flex items-center gap-1 text-[10px] font-medium text-lab-teal">
              <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
              Discovery Lab
            </div>
          </div>
        </div>

        <nav className="flex items-center gap-1 rounded-xl bg-slate-100 p-1" aria-label="Main navigation">
          {NAV_TABS.map(({ id, label, icon: Icon }) => {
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
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Right: Age switcher, Folder badge, Settings */}
      <div className="flex shrink-0 items-center gap-1.5 xl:gap-2">
        <div
          className="flex items-center rounded-xl border border-lab-border bg-slate-50 p-0.5"
          role="group"
          aria-label="Discovery depth level"
        >
          {AGE_LEVELS.map(({ id, name, range }) => {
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
                {name} <span className={active ? 'text-indigo-100' : 'text-slate-400'}>{range}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onChooseFolder}
          title={
            pinEnabled
              ? 'Workspace folder (PIN required to change)'
              : 'Click to change workspace folder'
          }
          className="flex max-w-[110px] items-center gap-1.5 rounded-xl border border-lab-border bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:border-lab-teal hover:bg-teal-50 hover:text-lab-teal xl:max-w-[160px]"
        >
          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-lab-amber" aria-hidden="true" />
          <span className="truncate">{workspaceName || 'Max-Scope'}</span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label={pinEnabled ? 'Settings (PIN protected)' : 'Settings'}
          data-pin-locked={pinEnabled ? 'true' : 'false'}
          className="relative flex h-9 items-center gap-1.5 rounded-xl border border-lab-border bg-white px-2.5 text-xs font-semibold text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50"
        >
          <Settings className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="hidden xl:inline">Settings</span>
          {pinEnabled && (
            <span
              className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-amber-100 text-amber-700"
              title="PIN lock enabled"
            >
              <Lock className="h-2.5 w-2.5" aria-hidden="true" />
            </span>
          )}
        </button>
      </div>
    </header>
  );
}
