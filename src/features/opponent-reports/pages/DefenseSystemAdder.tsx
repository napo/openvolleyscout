// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from 'react';
import type { OpponentReportDrawing } from '@src/domain/opponent-report/types';
import { useTranslation } from '@src/i18n';
import { listNamedDefenseSchemes, type NamedDefenseScheme } from '../defense-scheme-storage';
import { DEFENSE_SCHEME_GROUPS, type DefenseSchemeGroup } from '../model/defense-scheme';
import { buildDefenseSystemDrawing, DEFENSE_GROUP_ZONES, defenseGroupMainZone } from '../model/defense-system-page';

type Entry = NamedDefenseScheme & { group: DefenseSchemeGroup };

/**
 * "Defence systems": adds a page with one of the saved defence schemes (saved under a name in the
 * drawing editor of Block and defence) and says from which attack zone it is, e.g. "Defence with
 * attack from zone 4". The page keeps its own copy of the scheme.
 */
export function DefenseSystemAdder({ newId, onAdd }: { newId: () => string; onAdd: (drawing: OpponentReportDrawing) => void }) {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [pickedId, setPickedId] = useState('');
  const [zone, setZone] = useState('');
  const refresh = async () => {
    const lists = await Promise.all(DEFENSE_SCHEME_GROUPS.map(async (group) => (await listNamedDefenseSchemes(group).catch(() => [])).map((entry): Entry => ({ ...entry, group }))));
    setEntries(lists.flat());
  };
  useEffect(() => { void refresh(); }, []);
  const picked = entries.find((entry) => entry.id === pickedId);
  const choose = (id: string) => {
    setPickedId(id);
    const entry = entries.find((item) => item.id === id);
    setZone(entry ? defenseGroupMainZone(entry.group) : '');
  };
  const add = () => {
    if (!picked || !zone) return;
    const id = newId();
    const title = `${t('opponentReportDefenseSystemTitle', { zone })} · ${picked.name}`;
    onAdd(buildDefenseSystemDrawing({ id, title, group: picked.group, slots: picked.slots, objects: picked.objects }));
  };
  return (
    <div className="opponent-report__defense-systems">
      <h4>{t('opponentReportDefenseSystemsTitle')}</h4>
      <p className="opponent-report__hint">{entries.length > 0 ? t('opponentReportDefenseSystemsHint') : t('opponentReportDefenseSystemsNone')}</p>
      {entries.length > 0 ? (
        <div className="opponent-report__defense-systems-row">
          <label>{t('opponentReportDefenseSystemPick')}
            <select value={pickedId} onChange={(event) => choose(event.target.value)}>
              <option value="" />
              {entries.map((entry) => <option key={entry.id} value={entry.id}>{`${entry.name} (${t(`tacticalEditorDefenseGroup_${entry.group}`)})`}</option>)}
            </select>
          </label>
          <label>{t('opponentReportDefenseSystemZone')}
            <select value={zone} disabled={!picked} onChange={(event) => setZone(event.target.value)}>
              {picked ? DEFENSE_GROUP_ZONES[picked.group].map((value) => <option key={value} value={value}>{value}</option>) : null}
            </select>
          </label>
          <button type="button" className="btn-secondary" disabled={!picked} onClick={add}>{t('opponentReportDefenseSystemAdd')}</button>
        </div>
      ) : null}
    </div>
  );
}
