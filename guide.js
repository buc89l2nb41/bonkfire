// "게임 방법"의 움직이는 그림. 파일 없이 SVG로 그린다. 한 칸은 200x120이고 2.6초마다 되풀이한다.
const INK = "#1a0d08";
const BLUE = "#2fc8ff";
const GREEN = "#b6ff2e";
const LOOP = `dur="2.6s" repeatCount="indefinite"`;

const change = (attr, values, times) => `<animate attributeName="${attr}" values="${values}" keyTimes="${times}" ${LOOP}/>`;
const move = (what, values, times, type = "translate") =>
  `<g>${what}<animateTransform attributeName="transform" type="${type}" values="${values}" keyTimes="${times}" ${LOOP}/></g>`;
const at = (x, y, what) => `<g transform="translate(${x} ${y})">${what}</g>`;

// 발바닥 가운데가 (0, 0)이다.
function log(color, scared = false) {
  const eye = (x) => `<circle cx="${x}" cy="-23" r="${scared ? 4.6 : 3.8}" fill="#fff" stroke="${INK}" stroke-width="1.2"/><circle cx="${x}" cy="-23" r="1.8" fill="${INK}"/>`;
  return `<g stroke="${INK}" stroke-width="2.5"><rect x="-12" y="-6" width="9" height="7" rx="2" fill="#6b3d1e"/><rect x="3" y="-6" width="9" height="7" rx="2" fill="#6b3d1e"/>
    <rect x="-16" y="-44" width="32" height="40" rx="6" fill="#6b3d1e"/></g>
    <rect x="-11" y="-40" width="22" height="34" rx="4" fill="#d99a5b"/><rect x="-18" y="-40" width="36" height="7" rx="2.5" fill="${color}" stroke="${INK}" stroke-width="2"/>
    ${eye(-5)}${eye(5)}${scared ? `<ellipse cx="0" cy="-12" rx="3.5" ry="3" fill="#5a1c10"/>` : `<path d="M-4 -13q4 4 8 0" fill="none" stroke="#5a1c10" stroke-width="2"/>`}`;
}

const FLAME = `<path d="M0 2C-15 2 -17 -12 -9 -22C-8 -15 -4 -16 -3 -32C9 -23 17 2 0 2Z" fill="#f5230f" stroke="${INK}" stroke-width="2"/><path d="M0 0C-8 0 -8 -8 -3 -14C-1 -10 2 -11 2 -18C8 -11 9 0 0 0Z" fill="#ffd24a"/>`;

// 머리 위 불. 크기가 바뀐다.
const fire = (sizes, times) => at(0, -43, move(FLAME, sizes, times, "scale"));

// 왼쪽 위 불 게이지. 값은 0~100이다.
function gauge(values, times) {
  const widths = values.split(";").map((v) => v * 0.8).join(";");
  return `<rect x="10" y="9" width="84" height="13" rx="4" fill="#3a2620" stroke="${INK}" stroke-width="3"/>
    <rect x="12" y="11" height="9" width="0" fill="#ff6a1a">${change("width", widths, times)}</rect><path d="M52 11v9" stroke="#fff" stroke-width="2"/>`;
}

function pow(x, y, text, times) {
  return `<g opacity="0" transform="translate(${x} ${y})">${change("opacity", "0;0;1;1;0;0", times)}
    <path d="M0 -25L7 -13L22 -19L17 -6L31 0L17 7L21 19L7 13L0 25L-7 13L-21 19L-17 7L-31 0L-17 -6L-22 -19L-7 -13Z" fill="#ffe27a" stroke="${INK}" stroke-width="2.5"/>
    <text y="5" text-anchor="middle" font-family="Impact, 'Malgun Gothic', sans-serif" font-weight="900" font-size="14" fill="#f5230f">${text}</text></g>`;
}

const GROUND = `<path d="M-5 96H205V125H-5Z" fill="#7a4a30" stroke="${INK}" stroke-width="3"/>`;
const LAVA = `<path d="M0 0H210V60H0Z" fill="#ff5a14" stroke="${INK}" stroke-width="3"/><path d="M0 8l22 5 18-6 26 7 20-6 24 6 22-7 26 6 20-5 32 5" fill="none" stroke="#ffd24a" stroke-width="3"/>`;

const picture = (what) => `<svg viewBox="0 0 200 120" aria-hidden="true"><rect width="200" height="120" fill="#e0a9a6"/>
  <path d="M0 62q18 -18 38 -4q16 -20 42 -4q22 -18 44 0q20 -16 40 0q18 -12 36 2v70H0Z" fill="#b98aa8"/>${what}</svg>`;

export function guideCards(flood) {
  const cards = [
    ["걷기", "아무 데나 누른 채 끌면, 끈 쪽으로 걷습니다. 장작을 가리지 않아도 됩니다.", GROUND
      + at(0, 96, move(log(BLUE), "35 0;125 0;125 0", "0;0.8;1"))
      + at(160, 50, `<circle r="6" fill="none" stroke="#fff" stroke-width="3">${change("r", "6;20;6", "0;0.5;1")}${change("opacity", "1;0;1", "0;0.5;1")}</circle>
        <path d="M0 0V24L6 18L11 29L16 27L11 16H19Z" fill="#fff" stroke="${INK}" stroke-width="2.5"/>`)],
    ["BONK!", "떼면 돌진합니다. 상대를 맞히면 내 몸의 불이 확 꺼집니다.", GROUND
      + at(0, 96, move(log(BLUE) + fire("1;1;0.25;0.25", "0;0.4;0.5;1"), "40 0;40 0;88 0;80 0;80 0", "0;0.3;0.4;0.5;1"))
      + at(0, 96, move(move(log(GREEN, true), "0;0;200;200", "0;0.4;0.75;1", "rotate"), "126 0;126 0;175 -45;240 -50;240 -50", "0;0.4;0.55;0.75;1"))
      + pow(112, 62, "BONK!", "0;0.38;0.42;0.62;0.68;1") + gauge("85;85;25;25", "0;0.4;0.52;1")],
    ["불 번짐", "게이지가 흰 선을 넘으면 불이 저절로 커집니다. 가득 차면 탈락합니다.", GROUND
      + at(100, 96, log(BLUE, true) + fire("0.5;1.5;1.5", "0;0.85;1")) + gauge("50;100;100", "0;0.85;1")],
    ["벽에 부딪히기", "벽에 세게 부딪혀도 내 몸의 불이 조금 꺼집니다.", GROUND
      + `<path d="M146 97L150 58L168 40L192 50L206 97Z" fill="#8a6a5c" stroke="${INK}" stroke-width="3"/><path d="M168 40L172 68L150 58M172 68L192 97" fill="none" stroke="${INK}" stroke-width="2"/>`
      + at(0, 96, move(log(BLUE) + fire("0.9;0.9;0.45;0.45", "0;0.42;0.52;1"), "35 0;35 0;130 0;105 -14;85 0;85 0", "0;0.25;0.42;0.52;0.64;1"))
      + pow(146, 66, "텅!", "0;0.4;0.44;0.6;0.66;1") + gauge("70;70;40;40", "0;0.42;0.54;1")],
    ["용암", "닿으면 몸에 불이 붙고 튕깁니다. 튕기는 동안에도 움직입니다.", at(88, 101, LAVA)
      + `<path d="M-5 96H88V125H-5Z" fill="#7a4a30" stroke="${INK}" stroke-width="3"/>`
      + at(0, 96, move(log(BLUE, true) + fire("0;0;0.6;0.6", "0;0.36;0.42;1"), "40 0;84 0;118 12;104 -8;84 -13;62 -8;45 0;45 0", "0;0.26;0.36;0.48;0.57;0.66;0.78;1"))
      + gauge("15;15;35;35", "0;0.36;0.46;1")],
    ["붉은 원", "용암 덩어리가 떨어지고 잠시 불이 남습니다.", GROUND
      + `<ellipse cx="128" cy="104" rx="42" ry="8" fill="#3a100880" stroke="#ff2a10" stroke-width="4"/>`
      + at(0, 96, move(log(BLUE, true), "118 2;118 2;42 0;42 0", "0;0.12;0.45;1"))
      + at(128, 0, move(`<circle r="15" fill="#ff6a1a" stroke="${INK}" stroke-width="3"/><path d="M-9 -4l7 5 4-8 8 6" fill="none" stroke="#ffd24a" stroke-width="3"/>`, "0 -25;0 92;0 160;0 160", "0;0.52;0.54;1"))
      + `<g opacity="0">${change("opacity", "0;0;1;1;0", "0;0.52;0.55;0.92;1")}${at(106, 104, FLAME)}${at(150, 104, FLAME)}${at(128, 108, FLAME)}</g>`],
    ["BONK 대결", "서로 돌진해 부딪히면 둘 다 튕깁니다.", GROUND
      + at(0, 96, move(log(BLUE), "28 0;28 0;80 0;45 -30;22 0;22 0", "0;0.25;0.4;0.55;0.7;1"))
      + at(0, 96, move(log(GREEN), "172 0;172 0;120 0;155 -30;178 0;178 0", "0;0.25;0.4;0.55;0.7;1"))
      + pow(100, 60, "BONK!", "0;0.38;0.42;0.62;0.68;1")],
    ["용암이 넘침", `${flood}초가 지나면 넘쳐서 설 곳이 줄어듭니다.`, GROUND
      + `<path d="M112 125L118 76H174L182 125Z" fill="#8a6a5c" stroke="${INK}" stroke-width="3"/>`
      + at(0, 76, move(log(BLUE, true), "146 0;146 0;146 -8;146 0;146 -8;146 0", "0;0.5;0.62;0.74;0.86;1"))
      + at(-5, 0, move(LAVA, "0 122;0 86;0 86", "0;0.7;1"))],
  ];
  return cards.map(([title, text, what]) => `<figure>${picture(what)}<figcaption><b>${title}</b>${text}</figcaption></figure>`).join("");
}
