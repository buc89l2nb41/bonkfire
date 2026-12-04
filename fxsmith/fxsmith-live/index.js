// FXSmith의 반응하는 이펙트를 three.js 게임에서 재생하는 파일입니다. 이 폴더를 통째로 두고, three.js만 있으면 됩니다.
// (three.js r170, WebGLRenderer에서 확인했습니다. WebGPURenderer에서는 쓸 수 없습니다.)
//
//   import { FXLive } from './fxsmith/fxsmith-live/index.js';
//   const fx = new FXLive(scene, camera);
//   await fx.load('fire', './fxsmith/모닥불/effect.live.json');
//   await fx.load('boom', './fxsmith/폭발/effect.live.json');
//
//   fx.floor = 0;                        // 바닥 높이. 언덕이면 (x, z) => 높이, 없으면 null
//   fx.solid(wall);                      // 부딪힐 물체 (상자로 봅니다. 움직이거나 돌려도 됩니다)
//   fx.wind.set(2, 0, 0);                // 바람 (초당 거리). 언제든 바꿀 수 있습니다
//   fx.glow = 0;                         // 게임에 블룸이 있으면 빛 번짐을 끕니다 (기본 1)
//   fx.haze = false;                     // 불 위 아지랑이를 끕니다 (기본 켜짐. EffectComposer 안에서는 나오지 않습니다)
//
//   fx.shoot({ fly: 'fire', hit: 'boom' }, { from: gun, to: target, onHit: ({ object, point, normal }) => {} });   // 쏘기. to 대신 direction도 됩니다
//     순간마다 다른 이펙트: start(쏠 때), fly(날아가는 동안), hit(부딪힐 때), end(멀리서 사라질 때)
//     더 정할 수 있는 것: speed, range, size, gravity(떨어짐), bounces(튕기는 횟수), contact('bounce' | 'stop' | 'die' | 'pass')
//   const fire = fx.play('fire', { position: p });   // 제자리. parent를 주면 그 물체를 따라다닙니다
//   fire.stop();                         // 새로 나오는 것을 멈추고, 떠 있는 것은 저절로 사라집니다
//   fx.push(p, { strength: 60, radius: 3 });   // 떠 있는 연기와 불씨를 밀어내기 (음수면 당기기)
//
//   fx.update(dt);                       // 매 프레임, 지난 시간(초)
import './shapes.js';
export { FXLive } from './live_player.js';
