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

## 온라인 대전

최대 4명이 한 방에서 합니다. 대기실에서 이름을 적고, 빈자리를 봇으로 채울지 고릅니다. 각자 자기 장작을 계산하고 `server/`는 소식만 전합니다. 봇과 용암 덩어리와 승패는 먼저 들어온 사람의 브라우저가 맡고, 나가면 다음 사람이 이어받습니다.

이 PC에서 해 보기 (창 두 개로 `npm run dev` 주소를 엽니다):

```powershell
npm.cmd install --prefix server
node server/index.js
```

GrowRoll과 같은 오라클 서버에 올리기 (서버에 SSH로 들어가서, 처음 한 번):

```bash
git clone --depth 1 https://github.com/buc89l2nb41/bonkfire.git ~/bonkfire
cd ~/bonkfire
docker build -t bonkfire-server server
docker run -d --name bonkfire --restart unless-stopped -p 127.0.0.1:8081:8081 bonkfire-server

# 터널에 주소 추가
sudo sed -i 's|^  - service: http_status:404|  - hostname: bonkfire.testadd.party\n    service: http://localhost:8081\n&|' /etc/cloudflared/config.yml
cloudflared tunnel route dns growroll bonkfire.testadd.party
sudo systemctl restart cloudflared
```

서버 코드를 고친 뒤:

```bash
cd ~/bonkfire && git pull && docker build -t bonkfire-server server
docker rm -f bonkfire
docker run -d --name bonkfire --restart unless-stopped -p 127.0.0.1:8081:8081 bonkfire-server
```

배포한 게임은 `online.js`에 적힌 `wss://bonkfire.testadd.party`로 접속합니다. Vercel 환경변수는 필요 없습니다.

## 조작

- 마우스 왼쪽을 누른 채: 커서 쪽으로 걷기
- 떼기: BONK. 0.15초 이하는 약, 1.2초 이상은 강
- F: 전체 화면, M: 소리 끄기

용암을 밟으면 열을 받으며 림 쪽으로 튕겨 오르고, 다리와 가장자리는 타지 않습니다. 발밑이 없으면 떨어집니다. 용암에서 덩어리가 튀어나오고, 맞으면 튕기면서 불이 붙습니다. 떨어진 자리에는 잠시 불이 남아서 밟으면 게이지가 차고, 덩어리는 시간이 갈수록 자주 나옵니다. 게이지는 BONK로 상대를 맞히거나 벽에 부딪혀야 줄어들고, 절반을 넘으면 불이 번져 저절로 찹니다. 용암은 5초부터 차올라 30초에 넘칩니다. 시간 제한은 없고 마지막까지 남은 장작이 이깁니다.
