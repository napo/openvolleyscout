// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Text that nearly every shared link repeats: field names and fixed sentences of the match report.
 * The compressor starts from it, so a link does not carry it.
 *
 * FROZEN: a link can only be read with the very text it was written with. Never edit it, not even a
 * space. For a better one, add a new link version (see docs/shared-stats-link.md).
 */
export const COMPACT_DICTIONARY_V4 = [
  '["Match report","home","Set 1: started in reception","Set 2: started serving","starter","Set 1: starter in rotation 2","entry","Set 3: entry 1","home:',
  'team-total","Team total","set_summary","away","away:team-total","side_out_direct","counterattack","receive_points","serve_break_point","fbso","mtrp","',
  'Side-out / cambio palla diretto","Counterattack / contrattacco","Receive points / punti CP","Serve break point / punti BP","FBSO - First Ball Side-Out',
  '","MTRP - Make Them Play","AST - Attack after Service Turn","Direct CP wins / receive attempts","Transition wins / transition chances","Points won fro',
  'm reception phase","Points won while serving","Strict first-ball kills / receive attempts","Receptions leading to an attempted first-ball attack / rec',
  'eive attempts","Strict transition kills after a dig / attack-after-dig attempts","OpenVolleyScout","https://github.com/napo/openvolleyscout","OpenVoll',
  'eyScout v0.0.0 - https://github.com/napo/openvolleyscout - Free Software scouting system by napo","OpenVolleyScout v0.0.0 - https://github.com/napo/op',
  'envolleyscout","Free Software scouting system by napo","OpenVolleyScout is free software (AGPL-3.0-or-later) by napo: please keep the author\'s name in',
  ' this footer.","none"][4,3,false],[4,5,false],[4,3,"starter"],[4,5,"starter"],[0,1,2,3,4,5],[0,true,false,true,false],[1,3,"home","away",[3,1,2],[3,1,',
  '3],[3,2,3][["report","filters","selectedPlayerIds"],["title","competition","venue","dateLabel","homeTeamName","awayTeamName","homeSetsWon","awaySetsWo',
  'n","setScoreSummary","printTitle","printFilename","pngFilename","setSummaries","homeTabellino","awayTabellino","bottomSummaryBlocks","phaseVolume","fo',
  'oter","rotationStats","attackTransitionStats","servesPerPointStats","receptionsPerPointStats"],["setNumber","homeScore","awayScore","scoreLabel","dura',
  'tionLabel","partialScoreLabel"],["teamSide","teamName","sideLabel","setHeaders","rows","totals","setRows","setTotals"],["setNumber","label","title","s',
  'tartedServing","startedReceiving"],["playerId","jerseyNumber","playerName","teamSide","isCaptain","isLibero","entryLabel","entryMarkers","startingPosi',
  'tion","entered","liberoReplacement","liberoDetail","breakPointPoints","pointsWon","pointsLost","pointsWonLostLabel","serve","receive","attack","block"',
  '],["setNumber","kind","label","title","isFirstServer","isCaptain","isSetter"],["total","errors","aces","positiveRate","efficiency","servesPerPoint"],[',
  '"total","errors","perfect","positive","positiveRate","perfectRate","efficiency"],["total","kills","errors","blocked","killRate","efficiency"],["points',
  '","touches"],["playerId","jerseyNumber","playerName","teamSide","isCaptain","isLibero","entryLabel","entryMarkers","entered","liberoReplacement","libe',
  'roDetail","breakPointPoints","pointsWon","pointsLost","pointsWonLostLabel","serve","receive","attack","block"],["setNumber","kind","label","title"],["',
  'type","setNumber","setScore","opponentScore","durationLabel","partialScoreLabel","breakPointPoints","breakPointRate","sideOutRate","directPoints","ser',
  '","atk","blo","opponentErrors","pointsWon","pointsLost","pointsWonLostLabel","serve","receive","attack","block"],["id","title","subtitle","rows"],["te',
  'amSide","teamName","points","attempts","percentage"],["home","away"],["teamSide","teamName","sideOutPoints","breakPointPoints","sideOutAvgExchanges","',
  'breakPointAvgExchanges"],["appName","version","repositoryUrl","line","line1","line2","attributionNotice"],["away","home"],["rotationNumber","sideOutAt',
  'tempts","sideOutWins","sideOutPercentage","breakPointAttempts","breakPointWins","breakPointPercentage","pointsScored","pointsConceded"],["afterPositiv',
  'eReceive","afterNegativeReceive","counterattack"],["errors","blocked","points","total","pointRate"],["team","set","player","role","source","rallyPhase',
  '","skill","evaluations","tacticalSituation","scoreState","rotationIndex","playerCombinations","evaluationFilter","serverNumber","receiverNumber","atta',
  'ckerNumber","rotation","scoreRange","server","receiver","attacker","setterCalls","combinationCodes","attackBallTypes"]]',
].join('');
