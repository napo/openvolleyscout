// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "@src/i18n";

/** Half court seen from above, net at the top: the six starters on their positions (I serves, back right). */
export function HalfCourt({
  lineup,
  setters,
  liberos,
  label,
}: {
  lineup: ReadonlyArray<number | string>;
  /** Jersey number to name of the setters marked on the scoresheet (green ring, listed in the legend). */
  setters: ReadonlyMap<number, string>;
  /** Jersey number to name of the liberos: shown outside the court, listed in the legend. */
  liberos: ReadonlyMap<number, string>;
  label: string;
}) {
  // Positions I-VI on a court whose net is at the top: front row IV III II, back row V VI I.
  const { t } = useTranslation();
  const spots = [
    [150, 120],
    [150, 30],
    [90, 30],
    [30, 30],
    [30, 120],
    [90, 120],
  ] as const;
  return (
    <>
      <svg
        className="setup-referto-wizard__court"
        viewBox="0 0 180 190"
        role="img"
        aria-label={label}
      >
        <rect x="0" y="0" width="180" height="190" className="setup-referto-wizard__court-surround" />
        <rect
          x="2"
          y="2"
          width="176"
          height="146"
          className="setup-referto-wizard__court-floor"
        />
        <line
          x1="2"
          y1="2"
          x2="178"
          y2="2"
          className="setup-referto-wizard__court-net"
        />
        <line
          x1="2"
          y1="50"
          x2="178"
          y2="50"
          className="setup-referto-wizard__court-line"
        />
        {[...liberos.keys()].slice(0, 2).map((number, index) => (
          <g key={`libero-${number}`}>
            <circle cx={30 + index * 40} cy={170} r="14" className="setup-referto-wizard__libero" />
            <text x={30 + index * 40} y={175} textAnchor="middle" className="setup-referto-wizard__libero-number">{number}</text>
          </g>
        ))}
        {spots.map(([x, y], index) => (
          <g key={index}>
            {setters.has(Number(lineup[index])) ? (
              <circle
                cx={x}
                cy={y}
                r="23"
                className="setup-referto-wizard__setter-ring"
              />
            ) : null}
            <circle
              cx={x}
              cy={y}
              r="17"
              className="setup-referto-wizard__dot"
            />
            <text
              x={x}
              y={y + 5}
              textAnchor="middle"
              className="setup-referto-wizard__dot-number"
            >
              {String(lineup[index] ?? "")}
            </text>
          </g>
        ))}
      </svg>
      {setters.size > 0 || liberos.size > 0 ? (
        <ul className="setup-referto-wizard__court-legend">
          {[...setters].map(([number, name]) => (
            <li key={`setter-${number}`}>
              <span className="setup-referto-wizard__swatch setup-referto-wizard__swatch--setter" aria-hidden="true" />
              {t("refertoWizardSetter")}: {number} {name}
            </li>
          ))}
          {[...liberos].map(([number, name]) => (
            <li key={`libero-${number}`}>
              <span className="setup-referto-wizard__swatch setup-referto-wizard__swatch--libero" aria-hidden="true" />
              {t("refertoCourtLibero")}: {number} {name}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}
