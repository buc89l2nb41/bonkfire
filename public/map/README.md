# 맵

이 폴더에 MapSmith 굽기 결과를 넣습니다. 게임은 맵을 만들지 않고 `bundle.json`만 읽습니다.

필요한 파일: `bundle.json`, `map_lod0.glb`, `props.glb`, `instances.json`, `collision.glb`, `palette.png`, `markers.json`

게임은 `bundle.json`의 스타일이 `volcanic`이면 가장 촘촘한 메시(`map_lod0.glb`)와 나무·바위 `lod0`을 읽고, 질감·흐르는 용암·빛 번짐은 `volcanic.js`가 그립니다.

Vercel에 올리려면 이 파일들이 저장소 안의 `public/map`에 있어야 합니다.
