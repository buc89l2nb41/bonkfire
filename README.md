# BONKFIRE 웹

브라우저에서 하는 Bonkfire입니다. Vercel에 올리면 주소만으로 플레이합니다. three.js는 빌드에 포함되므로, 페이지가 인터넷에서 엔진을 따로 받지 않습니다.

맵 모양은 여기서 만들지 않습니다. MapSmith가 구운 묶음을 `public/map`에 넣으면 그 땅 위에서 합니다. 통나무 메시는 `public/log/Running.fbx`가 있을 때만 씁니다.

## 로컬에서 보기

실제 프로젝트 폴더에서:

```powershell
cd D:\MakerHub\Bonkfire
New-Item -ItemType Directory -Force -Path "public\map","public\log" | Out-Null
Copy-Item -Force "D:\Claude\MapSmith\exports\caldera\bake\*" "public\map\"
Copy-Item -Force "D:\Claude\MakerHub\data\cursor-refs\UnrealPartyGame-2ba98b9a9469\design\img\_tripo_inspect\Running.fbx" "public\log\Running.fbx"
npm install
npm run dev
```

브라우저에 나오는 주소(기본 http://localhost:5173)로 엽니다.

직접 구운 맵이 생기면 `public\map`에 그 파일을 다시 복사한 뒤 배포합니다.

## Vercel

같은 폴더에서, 맵과 통나무를 넣은 뒤에:

```powershell
cd D:\MakerHub\Bonkfire
npx vercel
```

이미 연결한 프로젝트에 다시 올릴 때는 `npx vercel --prod` 입니다. Git 저장소를 Vercel에 연결해도 됩니다. 빌드 명령은 `npm run build`, 출력 폴더는 `dist` 입니다.

## 조작

- 마우스 왼쪽을 누른 채: 커서 쪽으로 걷기
- 떼기: BONK. 0.15초 이하는 약, 0.5초 이상은 강
- 2인: 방향키는 카메라 기준, 스페이스를 눌렀다 뗌. 카메라는 1번 장작만 따라갑니다
- F: 전체 화면

용암 위에 서면 타고, 다리와 가장자리는 타지 않습니다. 발밑이 없으면 떨어집니다. 90초가 끝나면 용암에 더 가까운 쪽이 이깁니다.
