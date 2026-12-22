// The smallest whole mission, used to try missions in the game and as the example people can open: walk round the
// corner from the church in Saints Row, beat three Vice Kings, come back.
import { newMission, spot, type Mission } from './model'

export function proofMission(): Mission {
  const m = newMission('First Test')
  return {
    ...m, author: 'SR1 Map Studio', cash: 500, respect: 0, opens: 'intro',
    start: spot(-713, 84, -4, 0),
    steps: [
      { id: 'there', kind: 'go', text: 'Go to the corner down the street.', timeLimit: 0, spot: spot(-689, 54, -4, 0), radius: 3, bring: '' },
      {
        id: 'fight', kind: 'fight', text: 'Take out the Vice Kings.', timeLimit: 180, enemies: [
          { char: 'VK_X_M_Thug1-02', weapon: 'beretta', tough: 'normal', spot: spot(-677, 30, -4, 0) },
          { char: 'VK_X_M_Thug1-02', weapon: 'beretta', tough: 'normal', spot: spot(-675, 26, -3.84, 0) },
          { char: 'VK_X_M_Thug2-02', weapon: 'baseball_bat', tough: 'normal', spot: spot(-679, 27, -3.85, 0) },
        ],
      },
      { id: 'back', kind: 'go', text: 'Get back to the church.', timeLimit: 0, spot: spot(-713, 84, -4, 0), radius: 3, bring: '' },
    ],
  }
}
