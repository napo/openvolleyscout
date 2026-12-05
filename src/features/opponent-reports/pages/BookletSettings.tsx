import type { OpponentReport, OpponentReportBooklet } from '@src/domain/opponent-report/types';
import { PrintThemePicker } from '@src/components/PrintThemePicker';
import { readPrintLogo } from '@src/lib/theme/print-theme';
import { useTranslation } from '@src/i18n';
import type { ReportView } from '../model/report-view';
import { playerLabel } from '../model/report-keys';
import { DEFAULT_BOOKLET, type ReportBookletPlan } from '../model/report-booklet';

export function BookletSettings({ report, plan, attackers, update }: { report: OpponentReport; plan: ReportBookletPlan; attackers: ReportView['attackers']; update: (change: (report: OpponentReport) => OpponentReport) => void }) {
  const { t } = useTranslation();
  const settings = { ...DEFAULT_BOOKLET, ...report.booklet };
  const change = (patch: Partial<OpponentReportBooklet>) => update((current) => ({ ...current, booklet: { ...DEFAULT_BOOKLET, ...current.booklet, ...patch } }));
  return <section className="tactical-booklet-settings" aria-label={t('bookletFormat')}>
    <label><strong>{t('bookletFormat')}</strong><select className="form-select" value={settings.format} onChange={(event) => {
      const format = event.target.value as OpponentReportBooklet['format'];
      change({ format, ...(format !== 'custom' ? { base: format } : {}) });
    }}>
      <option value="compact">{t('bookletCompact')}</option><option value="extended">{t('bookletExtended')}</option><option value="custom">{t('bookletCustom')}</option>
    </select></label>
    <p className="opponent-report__hint">{t('bookletHelp')}</p>
    <div className="tactical-booklet-settings__theme">
      <strong>{t('printThemeReportTitle')}</strong>
      <PrintThemePicker allowInherit value={report.booklet?.printTheme} onChange={(printTheme) => update((current) => {
        const booklet = { ...DEFAULT_BOOKLET, ...current.booklet };
        if (printTheme) booklet.printTheme = printTheme; else delete booklet.printTheme;
        return { ...current, booklet };
      })} />
      {readPrintLogo() ? <label><input type="checkbox" checked={!report.booklet?.hideClubLogo} onChange={(event) => change({ hideClubLogo: !event.target.checked })} />{t('printLogoShowInReport')}</label> : null}
    </div>
    {settings.format === 'custom' ? <>
      <label>{t('bookletBase')}<select className="form-select" value={settings.base} onChange={(event) => change({ base: event.target.value as OpponentReportBooklet['base'] })}>
        <option value="compact">{t('bookletCompact')}</option><option value="extended">{t('bookletExtended')}</option>
      </select></label>
      <label><input type="checkbox" checked={settings.includeBoardExtras} onChange={(event) => change({ includeBoardExtras: event.target.checked })} />{t('bookletBoardExtras')}</label>
    </> : null}
    <label><input type="checkbox" checked={settings.includeTeam ?? false} onChange={(event) => change({ includeTeam: event.target.checked })} />{t('bookletTeam')}</label>
    <div className="tactical-booklet-settings__row">
      <label><input type="checkbox" checked={settings.includeAttackers !== false} onChange={(event) => change({ includeAttackers: event.target.checked })} />{t('bookletAttackers')}</label>
      <label className="tactical-booklet-settings__switch">
        <span>{t('bookletDefenseDrawing')}</span>
        <input type="checkbox" role="switch" disabled={settings.includeAttackers === false} checked={settings.includeDefenseDrawing === true} onChange={(event) => update((current) => {
          const on = event.target.checked;
          const booklet = { ...DEFAULT_BOOKLET, ...current.booklet, includeDefenseDrawing: on };
          if (!on) return { ...current, booklet };
          // Player by player, one card per attack start zone, so each card can hold a defence.
          const views = current.attackerViews?.length ? current.attackerViews : [{ id: 'all', label: t('opponentReportAttackAll') }];
          return { ...current, booklet, attackerViews: views.map((entry) => ({ ...entry, splitBy: 'attackZones' as const })) };
        })} />
        <span className="tactical-booklet-settings__help" tabIndex={0} role="img" aria-label={t('bookletDefenseDrawingHelp')} title={t('bookletDefenseDrawingHelp')}>?</span>
      </label>
    </div>
    <label><input type="checkbox" checked={settings.includeServe} onChange={(event) => change({ includeServe: event.target.checked })} />{t('bookletServe')}</label>
    <label><input type="checkbox" checked={settings.includeZones ?? false} onChange={(event) => change({ includeZones: event.target.checked })} />{t('bookletZones')}</label>
    {attackers.length ? <details><summary>{t('bookletAttackTextOnly')}</summary>
      <p>{t('bookletAttackTextOnlyHelp')}</p>
      {[...attackers].sort((a,b)=>(a.attempts ?? 0)-(b.attempts ?? 0) || a.player.key.localeCompare(b.player.key)).map(attacker=><label key={attacker.player.key}>
        <input type="checkbox" checked={settings.textOnlyAttackerKeys?.includes(attacker.player.key) ?? false} onChange={event=>{
          const keys=new Set(settings.textOnlyAttackerKeys ?? []);
          if(event.target.checked)keys.add(attacker.player.key);else keys.delete(attacker.player.key);
          change({textOnlyAttackerKeys:[...keys]});
        }}/>{playerLabel(attacker.player)}{attacker.attempts !== undefined ? ` · ${t('opponentReportAttackAll')}: ${attacker.attempts}` : ''}
      </label>)}
    </details> : null}
    <p role="status"><strong>{t('bookletCount', { pages: plan.pages.length, sheets: plan.sheets })}</strong>{plan.paddingPages ? <> · {t('bookletPadding', { n: plan.paddingPages })}</> : null}</p>
    {plan.paddingPages >= 2 && settings.format === 'extended' ? <p className="opponent-report__hint">
      {t('bookletPaddingHint', { n: plan.paddingPages })}{' '}
      <button type="button" className="btn-secondary btn-small" onClick={() => change({ format: 'compact', base: 'compact' })}>{t('bookletUseCompact')}</button>
    </p> : null}
    <p className="opponent-report__hint">{t('bookletPrintHelp')}</p>
    {settings.format === 'compact' || settings.format === 'custom' && settings.base === 'compact' ? <p className="opponent-report__hint">{t('bookletSmall')}</p> : null}
  </section>;
}
