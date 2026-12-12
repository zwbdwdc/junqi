// Composed positions, independent of any player's saved games.
// Numbers refer to the same 62 stations used by the referee, red is human.
export const EXERCISES = [
  {
    id: 'switchback', name: '千里排雷', limit: 2, theme: '铁路转弯',
    human: [[58,'flag'], [34,'engineer']],
    ai: [[1,'flag'], [0,'mine'], [2,'mine'], [6,'mine'], [37,'regiment']],
    lesson: '工兵可以沿空铁路连续拐弯，直接排掉旗前的地雷。'
  },
  {
    id: 'camp', name: '借营过路', limit: 3, theme: '行营斜线',
    human: [[56,'flag'], [17,'general']],
    ai: [[1,'flag'], [0,'mine'], [2,'mine'], [7,'mine'], [12,'regiment'], [16,'platoon']],
    lesson: '两个行营由斜线相连。绕过正面的地雷，军长可以从侧面切入。'
  },
  {
    id: 'blockade', name: '釜底抽薪', limit: 2, theme: '无棋可走',
    human: [[58,'flag'], [0,'company'], [7,'regiment']],
    ai: [[3,'flag'], [4,'mine'], [8,'mine'], [2,'bomb'], [6,'platoon']],
    lesson: '先吃排长。炸弹若进大本营就被困住，若出来便可兑掉。让对方无子可动也能赢。'
  },
  {
    id: 'rescue', name: '回师救旗', limit: 3, theme: '攻守次序',
    human: [[56,'flag'], [52,'general'], [11,'regiment']],
    ai: [[1,'flag'], [0,'mine'], [2,'mine'], [51,'division'], [48,'company']],
    lesson: '对方师长一步就能夺旗。军长先解围，再由团长从行营出击。'
  },
  {
    id: 'ridge', name: '出山奇袭', limit: 3, theme: '山界出口',
    human: [[56,'flag'], [61,'engineer']],
    ai: [[3,'flag'], [2,'mine'], [4,'mine'], [8,'mine'], [38,'division']],
    lesson: '出山要单独走一手。先在师长够不到的铁路站落脚，再转弯排雷。'
  },
  {
    id: 'exchange', name: '虎口换将', limit: 3, theme: '先除守卫',
    human: [[58,'flag'], [11,'regiment'], [10,'bomb']],
    ai: [[1,'flag'], [0,'mine'], [2,'mine'], [7,'mine'], [5,'general'], [38,'company']],
    lesson: '团长直接出营会被军长拦截。先用炸弹换掉军长，便可守住通向军旗的一格。'
  },
  {
    id: 'relay', name: '前赴后继', limit: 3, theme: '双子接应',
    human: [[56,'flag'], [20,'engineer'], [5,'regiment']],
    ai: [[1,'flag'], [0,'mine'], [2,'mine'], [6,'mine'], [11,'company'], [38,'platoon']],
    lesson: '先让工兵排雷。守军若离营反吃，团长就能补上，守军不动则由工兵直接夺旗。'
  },
  {
    id: 'breach', name: '破关夺隘', limit: 4, theme: '沿线接力',
    human: [[56,'flag'], [10,'brigade'], [7,'bomb']],
    ai: [[3,'flag'], [2,'mine'], [4,'mine'], [8,'general'], [13,'company']],
    lesson: '炸弹先除掉旗前的军长。旅长沿左路北上，下一手再转向旗前。'
  },
  {
    id: 'last-chance', name: '孤军逆转', limit: 4, theme: '两线竞速',
    human: [[56,'flag'], [52,'bomb'], [61,'engineer']],
    ai: [[3,'flag'], [2,'mine'], [4,'mine'], [8,'mine'], [51,'general'], [37,'regiment']],
    lesson: '先兑掉逼近军旗的军长，再判断团长能封住哪条铁路。从另一侧出山，三手夺旗。'
  }
];
