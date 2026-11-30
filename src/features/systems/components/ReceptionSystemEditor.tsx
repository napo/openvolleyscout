import { useEffect, useRef, useState } from 'react';
import { TeamSelectBox } from '@src/components/TeamSelectBox';
import type { ChangeEvent, PointerEvent } from 'react';
import {
  DEFAULT_PLAYING_SYSTEM,
  DEFAULT_RECEPTION_SYSTEM_BLOCK,
  RECEPTION_ROTATIONS,
  getRotationsDifferentFromBase,
} from '@src/config/systems';
import { confirmAction } from '@src/components/confirm-dialog';
import {
  getNearestDataVolleyZone,
  getRoleLabel,
  getReceptionOverlapFaults,
  getRoleOrder,
  hasAdvancedLiberoPosition,
  type OverlapFault,
  getSetterRotationLabel,
  type ReceptionPosition,
  type ReceptionRotation,
  type ReceptionSystemBlock,
} from '@src/domain/systems';
import type { ArchivedTeam } from '@src/domain/team/types';
import { useTranslation } from '@src/i18n';

interface ReceptionSystemEditorProps {
  activeBlock: ReceptionSystemBlock;
  /** Archived teams a system can be assigned to. */
  teams: ArchivedTeam[];
  onSaveBlock: (block: ReceptionSystemBlock) => void;
  onDeleteBlock: (blockId: string) => void;
  /** Saves this system as a configuration file that can be imported again. */
  onExportBlock: (block: ReceptionSystemBlock) => void;
}

function clampPercentage(value: number): number {
  return Math.min(100, Math.max(0, value));
}

function getPointerCoordinates(
  event: PointerEvent,
  courtElement: HTMLDivElement | null,
): { x: number; y: number } | null {
  if (!courtElement) {
    return null;
  }

  const bounds = courtElement.getBoundingClientRect();
  if (bounds.width === 0 || bounds.height === 0) {
    return null;
  }

  return {
    x: clampPercentage(((event.clientX - bounds.left) / bounds.width) * 100),
    y: clampPercentage(((event.clientY - bounds.top) / bounds.height) * 100),
  };
}

function updatePositionCoordinates(
  positions: ReceptionPosition[],
  role: ReceptionPosition['role'],
  x: number,
  y: number,
): ReceptionPosition[] {
  return positions.map((position) => (
    position.role === role
      ? {
          ...position,
          x,
          y,
          dataVolleyZone: getNearestDataVolleyZone(x, y),
        }
      : position
  ));
}

function getRotationPositions(
  block: ReceptionSystemBlock,
  rotation: ReceptionRotation,
): ReceptionPosition[] {
  return block.rotations.find((entry) => entry.rotation === rotation)?.positions ?? [];
}

function cloneReceptionSystemBlock(block: ReceptionSystemBlock): ReceptionSystemBlock {
  return {
    ...block,
    roleSequence: [...block.roleSequence],
    rotations: block.rotations.map((rotation) => ({
      ...rotation,
      positions: rotation.positions.map((position) => ({ ...position })),
    })),
  };
}

// Initials of setter - outside hitter - middle blocker, in the UI language.
const ROLE_ORDER_LABEL_KEYS = { PSC: 'roleOrderPsc', PCS: 'roleOrderPcs' } as const;

export function ReceptionSystemEditor({
  activeBlock,
  teams,
  onSaveBlock,
  onDeleteBlock,
  onExportBlock,
}: ReceptionSystemEditorProps) {
  const { t, locale } = useTranslation();
  const courtRef = useRef<HTMLDivElement>(null);
  const [draftBlock, setDraftBlock] = useState<ReceptionSystemBlock>(() => cloneReceptionSystemBlock(activeBlock));
  const [selectedRotation, setSelectedRotation] = useState<ReceptionRotation>(1);
  const [draggingRole, setDraggingRole] = useState<ReceptionPosition['role'] | null>(null);
  const [isModified, setIsModified] = useState(false);
  const [isSaved, setIsSaved] = useState(false);

  useEffect(() => {
    setDraftBlock(cloneReceptionSystemBlock(activeBlock));
    setSelectedRotation(1);
    setDraggingRole(null);
    setIsModified(false);
    setIsSaved(false);
  }, [activeBlock]);

  const selectedPositions = getRotationPositions(draftBlock, selectedRotation);
  // Overlap rule at serve time (the back-row middle marker is the libero).
  const getFaults = (rotation: ReceptionRotation): OverlapFault[] => getReceptionOverlapFaults(
    draftBlock.roleSequence,
    rotation,
    getRotationPositions(draftBlock, rotation),
  );
  const selectedFaults = getFaults(selectedRotation);
  const describeFault = (fault: OverlapFault): string => (fault.kind === 'depth'
    ? t('overlapFaultDepth', { front: fault.front, back: fault.back })
    : t('overlapFaultLateral', { left: fault.left, right: fault.right }));
  const selectedRotationLabel = getSetterRotationLabel(selectedRotation, locale);
  const hasLiberoWarning = (rotation: ReceptionRotation) => hasAdvancedLiberoPosition(
    draftBlock.roleSequence, rotation, getRotationPositions(draftBlock, rotation),
  );
  const selectedLiberoWarning = hasLiberoWarning(selectedRotation);

  const updateDraftPosition = (role: ReceptionPosition['role'], event: PointerEvent) => {
    const coordinates = getPointerCoordinates(event, courtRef.current);
    if (!coordinates) {
      return;
    }

    setDraftBlock((current) => ({
      ...current,
      rotations: current.rotations.map((rotation) => (
        rotation.rotation === selectedRotation
          ? {
              ...rotation,
              positions: updatePositionCoordinates(rotation.positions, role, coordinates.x, coordinates.y),
            }
          : rotation
      )),
    }));
    setIsModified(true);
    setIsSaved(false);
  };

  const handlePointerDown = (role: ReceptionPosition['role'], event: PointerEvent<HTMLButtonElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    setDraggingRole(role);
    updateDraftPosition(role, event);
  };

  const handlePointerMove = (role: ReceptionPosition['role'], event: PointerEvent<HTMLButtonElement>) => {
    if (draggingRole !== role) {
      return;
    }

    updateDraftPosition(role, event);
  };

  const handlePointerEnd = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    setDraggingRole(null);
  };

  const handleTeamChange = (event: ChangeEvent<HTMLSelectElement>) => {
    setDraftBlock((current) => ({
      ...current,
      teamId: event.target.value || undefined,
    }));
    setIsModified(true);
    setIsSaved(false);
  };

  const handleNameChange = (event: ChangeEvent<HTMLInputElement>) => {
    setDraftBlock((current) => ({
      ...current,
      name: event.target.value,
    }));
    setIsModified(true);
    setIsSaved(false);
  };

  const getPersistableDraftBlock = (): ReceptionSystemBlock => ({
    ...draftBlock,
    name: draftBlock.name.trim() || t('untitledSystem'),
    teamId: draftBlock.teamId || undefined,
    playingSystemId: draftBlock.playingSystemId ?? DEFAULT_PLAYING_SYSTEM.id,
    roleSequence: draftBlock.roleSequence.length > 0
      ? draftBlock.roleSequence
      : DEFAULT_PLAYING_SYSTEM.roleSequence,
  });

  // The built-in base system, saved on this device, may be an older or edited copy.
  const baseDifferences = draftBlock.id === DEFAULT_RECEPTION_SYSTEM_BLOCK.id
    ? getRotationsDifferentFromBase(draftBlock.rotations)
    : [];

  const handleRestoreBase = async () => {
    if (!(await confirmAction(t('baseReceptionRestoreConfirm')))) return;
    const nextBlock: ReceptionSystemBlock = {
      ...getPersistableDraftBlock(),
      roleSequence: [...DEFAULT_RECEPTION_SYSTEM_BLOCK.roleSequence],
      rotations: DEFAULT_RECEPTION_SYSTEM_BLOCK.rotations.map((rotation) => ({
        rotation: rotation.rotation,
        positions: rotation.positions.map((position) => ({ ...position })),
      })),
    };
    onSaveBlock(nextBlock);
    setDraftBlock(nextBlock);
    setIsModified(false);
    setIsSaved(true);
  };

  const handleSave = () => {
    const nextBlock = getPersistableDraftBlock();

    onSaveBlock(nextBlock);
    setDraftBlock(nextBlock);
    setIsModified(false);
    setIsSaved(true);
  };

  // Exports what is on screen, unsaved changes included.
  const handleExport = () => {
    onExportBlock(getPersistableDraftBlock());
  };

  const handleDelete = () => {
    onDeleteBlock(activeBlock.id);
  };

  const renderPositionMarker = (position: ReceptionPosition) => {
    const roleLabel = getRoleLabel(position.role, locale);

    return (
      <button
        key={position.role}
        type="button"
        className={`reception-system-editor__marker${draggingRole === position.role ? ' is-dragging' : ''}`}
        style={{
          left: `${position.x}%`,
          top: `${position.y}%`,
        }}
        aria-label={t('receptionMarkerLabel', {
          role: roleLabel,
        })}
        onPointerDown={(event) => handlePointerDown(position.role, event)}
        onPointerMove={(event) => handlePointerMove(position.role, event)}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
      >
        <strong>{roleLabel}</strong>
      </button>
    );
  };

  const roleOrder = getRoleOrder(draftBlock.roleSequence);
  const roleSequenceLabel = draftBlock.roleSequence
    .map((role) => getRoleLabel(role, locale))
    .join(', ');

  return (
    <section className="reception-system-editor" aria-label={t('receptionSystem')}>
      <div className="reception-system-editor__toolbar">

        <TeamSelectBox compact label={t('systemTeam')} controlId="reception-system-team" className="systems-editor__team-box">
          <select id="reception-system-team" className="systems-editor__input" value={draftBlock.teamId ?? ''} onChange={handleTeamChange}>
            <option value="">{t('systemTeamNone')}</option>
            {teams.map((team) => (
              <option key={team.id} value={team.id}>{team.name}</option>
            ))}
          </select>
        </TeamSelectBox>

        <label className="systems-editor__field">
          <span className="systems-editor__label">{t('systemName')}</span>
          <input
            className="systems-editor__input"
            value={draftBlock.name}
            onChange={handleNameChange}
            placeholder={t('systemNamePlaceholder')}
          />
        </label>

        <div className="reception-system-editor__save-group">
          <div className="reception-system-editor__actions">
            <button type="button" className="btn-primary" onClick={handleSave}>
              {t('saveSystem')}
            </button>
            <button type="button" className="btn-secondary" onClick={handleDelete}>
              {t('deleteSystem')}
            </button>
            <button type="button" className="btn-secondary" onClick={handleExport}>
              {t('exportConfiguration')}
            </button>
          </div>
          <span className="reception-system-editor__status" aria-live="polite">
            {isSaved ? t('systemSaved') : isModified ? t('unsavedChanges') : ''}
          </span>
        </div>
      </div>

      {baseDifferences.length > 0 ? (
        <div className="reception-system-editor__faults" role="status">
          <strong>{t('baseReceptionDiffersTitle')}</strong>
          <p>
            {t('baseReceptionDiffersText', {
              rotations: baseDifferences.map((rotation) => getSetterRotationLabel(rotation, locale)).join(', '),
            })}
          </p>
          <button type="button" className="btn-secondary btn-small" onClick={() => void handleRestoreBase()}>
            {t('baseReceptionRestore')}
          </button>
        </div>
      ) : null}

      <div className="reception-system-editor__playing-system">
        <span className="systems-editor__summary-label">{t('roleOrder')}</span>
        <strong className="systems-editor__summary-value">
          {roleOrder ? `${t(ROLE_ORDER_LABEL_KEYS[roleOrder])} · ${roleSequenceLabel}` : roleSequenceLabel}
        </strong>
      </div>

      <div className="reception-system-editor__selectors">
        <div className="reception-system-editor__rotation-tabs" aria-label={t('setterRotation')}>
          {RECEPTION_ROTATIONS.map((rotation) => (
            <button
              key={rotation}
              type="button"
              className={`reception-system-editor__rotation-tab${selectedRotation === rotation ? ' is-active' : ''}${
                getFaults(rotation).length > 0 ? ' has-fault' : hasLiberoWarning(rotation) ? ' has-warning' : ''
              }`}
              onClick={() => setSelectedRotation(rotation)}
              title={getFaults(rotation).length > 0 ? t('overlapFaultsTitle') : hasLiberoWarning(rotation) ? t('liberoPositionWarningTitle') : undefined}
            >
              {getSetterRotationLabel(rotation, locale)}
              {getFaults(rotation).length > 0 || hasLiberoWarning(rotation) ? ' !' : ''}
            </button>
          ))}
        </div>
      </div>

      <div className="reception-system-editor__workspace">
        <div
          ref={courtRef}
          className="reception-system-editor__court"
          aria-label={`${t('receptionSystemCourt')} ${selectedRotationLabel}`}
        >
          <div className="reception-system-editor__net" aria-hidden="true" />
          <div className="reception-system-editor__attack-line" aria-hidden="true" />

          {selectedPositions.map(renderPositionMarker)}
        </div>
      </div>

      {selectedFaults.length > 0 ? (
        <div className="reception-system-editor__faults" role="status">
          <strong>{t('overlapFaultsTitle')}</strong>
          <ul>
            {selectedFaults.map((fault) => (
              <li key={describeFault(fault)}>{describeFault(fault)}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {selectedLiberoWarning ? (
        <div className="systems-editor__warning" role="status">
          <strong>{t('liberoPositionWarningTitle')}</strong>
          <p>{t('liberoPositionWarning')}</p>
          <p>{t('liberoReceptionPositionNote')}</p>
        </div>
      ) : null}
    </section>
  );
}
