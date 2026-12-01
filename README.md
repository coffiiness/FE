# Vue3 + Vite

This template should help get you started developing with Vue 3 in Vite. The template uses Vue 3 `<script setup>` SFCs, check out the [script setup docs](https://v3.vuejs.org/api/sfc-script-setup.html#sfc-script-setup) to learn more.

Learn more about IDE Support for Vue in the [Vue Docs Scaling up Guide](https://vuejs.org/guide/scaling-up/tooling.html#ide-support).

## 시연 계정 빠른 로그인 운영 설정

기존 `POST /api/v1/users/login`을 그대로 사용합니다. 사용자 ID·JWT role·Workspace 소속은 서버 응답을 따릅니다. HR/면접관은 Workspace 멤버 유형이며 두 대표 계정의 사용자 role은 `MEMBER`입니다.

| 빌드 환경변수 | 용도 |
| --- | --- |
| `VITE_DEMO_HR_EMAIL` | `hr.16f608eec91d@example.invalid` |
| `VITE_DEMO_HR_PASSWORD` | 계정 생성 시 운영자가 설정한 HR 시연 비밀번호 |
| `VITE_DEMO_INTERVIEWER_EMAIL` | `interviewer.16f608eec91d@example.invalid` |
| `VITE_DEMO_INTERVIEWER_PASSWORD` | 계정 생성 시 운영자가 설정한 면접관 시연 비밀번호 |

`VITE_` 값은 **빌드 시 브라우저 번들에 포함되는 공개 값**입니다. 환경변수는 비밀번호 암호화 또는 브라우저 비공개 수단이 아닙니다. 공개 체험 전용 계정만 설정하며 실제 사용자·운영 관리자 인증정보는 사용하지 않습니다. 비밀번호는 Git, 예제 파일, 로그, 캡처 및 보고서에 기록하지 않습니다. `.env.example`에는 변수명과 설명만 있습니다. 로컬 설정은 Git에서 제외된 `.env.local` / `.env.production.local`을 사용합니다. 기존 추적 파일 `.env.development`와 `.env.production`의 공개 API 주소와 기존 샘플 설정은 유지합니다.

한 계정의 이메일 또는 비밀번호가 없거나 공백이면 해당 빠른 로그인 버튼만 비활성화됩니다. 다른 계정으로 대체하지 않으며 일반 로그인과 기본 CI 빌드는 계속 동작합니다. 실제 비밀번호를 모르면 계정 생성 운영자에게 기존 설정값을 확인해야 합니다. 값을 임의 생성하거나 BCrypt 해시에서 복원하지 않습니다. 재사용할 때에는 운영자가 보관한 기존 값을 동일하게 주입합니다. 데이터 초기화 시 두 사용자의 기존 해시, `MEMBER` 역할, 활성 Workspace 소속과 HR/INTERVIEWER 멤버 유형을 보존하는지 운영자가 확인해야 합니다. 자동 초기화 Timer 적용 및 특정 초기화 시각은 확인되지 않았습니다.

Cloudflare Pages 설정 절차:

1. Cloudflare Dashboard → **Workers & Pages → 해당 Pages 프로젝트 → Settings → Variables and Secrets**에서 **Production**을 선택합니다.
2. 위 네 변수를 빌드 환경에 설정합니다. 기존 `VITE_API_BASE_URL`을 확인합니다. 설정한 값은 다음 빌드에서 적용됩니다.
3. 저장소의 빌드 명령은 `npm run build`, 출력은 `dist`, Node 버전은 `.node-version`의 **22**입니다. Pages의 연결 저장소·프로덕션 브랜치·루트 디렉터리·기존 빌드 명령은 운영자가 대조해야 합니다. 저장소에는 Pages 배포 workflow / Wrangler 설정이 없어 실제 대시보드 값은 여기서 확인할 수 없습니다.
4. **Preview**는 별도 환경입니다. 기본적으로 네 변수를 생략해 빠른 로그인을 비활성화합니다. 체험이 필요하면 공개 체험 전용 계정만 별도로 설정하고 Preview의 API 대상과 제한 정책을 확인합니다.
5. 현재 GitHub Actions는 Node 22에서 `npm ci`, `npm test`, `npm run build`를 수행하며 `VITE_API_BASE_URL`만 설정합니다. 회귀 테스트 단계를 추가했고 배포 단계는 없습니다. 네 시연 변수나 운영 비밀번호는 기본 CI에 필요하지 않습니다. 외부 파이프라인이 미리 빌드한 `dist`를 업로드한다면 Pages 설정이 아닌 **그 빌드 단계**에서 변수를 주입해야 합니다.
6. 본 작업은 운영 설정 변경·배포를 수행하지 않습니다. 실제 적용 후 로그인, 멤버 유형, 시연 안내, BE 제한, 429의 `Retry-After` 노출을 통합 검증해야 합니다.

공식 설정 참고: [Cloudflare Pages 빌드 및 환경변수](https://developers.cloudflare.com/pages/configuration/build-configuration/), [Vite 환경변수](https://vite.dev/guide/env-and-mode).

관리자 빠른 로그인은 개발·운영 모두 제거했습니다. 일반 관리자 로그인과 기존 관리자 화면·접근 처리는 유지합니다. 과거 Git 이력 및 배포 번들에는 기존 공개 값이 남아 있을 수 있습니다. 그 값이 실제 운영 관리자 인증정보와 일치하는지는 확인하지 않았습니다. 운영자가 안전한 경로에서 대조하고, 일치하거나 재사용했다면 비밀번호 교체·기존 세션 폐기·이전 배포 접근 정리를 검토해야 합니다. 이 작업에서는 Git 이력을 재작성하거나 관리자 비밀번호를 변경하지 않습니다.

## 시연 UI 및 오류 처리 검증

인증된 `GET /users/me/workspace` 응답의 `workspaceId`가 `16f608ee-c91d-5ff1-a788-da19ef49d81b`일 때만 시연 안내와 버튼 제한을 적용합니다. 이메일, Workspace 이름, 빠른 로그인 종류로 권한을 결정하지 않습니다. 조회 실패·알 수 없는 소속은 일반 기능을 차단하지 않습니다. 실제 접근 제어는 BE가 수행합니다.

BE `dev@9d8ee7a7`을 읽기 전용으로 대조했습니다. 멤버 초대/권한/그룹 배정/탈퇴, 그룹 삭제, 결제 변경, Google Calendar 연결/해제, 자동화 규칙 변경, 기존 지원서 양식 수정/상태 변경/삭제, 알림 삭제는 제한 대상입니다. 해당 화면의 명확한 버튼을 비활성화했습니다. 그룹 생성·수정, 양식 생성, 주요 채용·지원자 단계 변경·면접·회의실 예약·캘린더 체험은 전역 차단하지 않습니다. BE에서는 계정 삭제 및 이메일 인증 흐름의 guard를 확인했습니다. 현재 FE에 별도의 계정 정보·비밀번호 변경/재설정 화면은 없어 추가 UI 제한은 구현하지 않았습니다. Workspace 생성·초대 수락은 BE 제한 및 기존 화면 오류 안내를 따릅니다. 별도의 Workspace 전환 UI는 없습니다. 이메일·외부 동기화의 서버 자동 실행은 BE가 차단하므로 체험용 일정 생성 자체를 숨기지 않습니다.

공통 클라이언트는 HTTP 상태와 `error.customCode`를 함께 확인해 6가지 자원 제한 메시지를 기존 화면의 오류/모달에 전달합니다. 일반 403/409는 기존 처리를 유지합니다. BE의 `error.message`는 영문 일반 문구이므로, 자원 제한 코드가 아닌 오류는 각 화면의 기존 한국어 안내를 그대로 표시합니다. Interceptor는 Toast를 생성하지 않으며 자동 재시도하지 않습니다. 동시 진행 중인 동일 JSON 변경 요청만 하나의 전송을 공유하고 완료 후의 새 사용자 요청은 허용합니다. 다운로드의 JSON Blob 제한 오류도 처리하며, 제한 오류 이후 클라이언트 Excel 생성으로 우회하지 않습니다. 지원서 양식 변경 요청의 기존 대체 경로 재전송도 제거했습니다.

429의 `Retry-After`는 초 또는 HTTP-date를 읽을 수 있을 때 대략적인 대기 안내를 추가합니다. 누락/잘못된 값/미노출 시 기본 안내를 사용합니다. BE 소스 CORS는 `Retry-After`를 expose하지만 운영 프록시까지 포함한 실제 응답은 미검증입니다.

SSE는 기존 Bearer 및 `X-Tenant-ID` 인증의 fetch 스트림을 유지합니다. 한 store에서 연결 하나와 예약 하나만 유지하며 지수 backoff(3초 기준, jitter 75~100%, 로컬 최대 60초)를 사용합니다. 유효한 `Retry-After`가 더 길면 그 시간 이상 기다립니다. 데이터를 받은 연결이 30초 이상 유지된 뒤 끊긴 경우에만 실패 횟수를 초기화하고, 연속 실패 9회 시 중단합니다. BE가 구독 직후 `connected` 이벤트를 보내므로, 연결 직후 끊기는 연결도 실패로 계산합니다. 401/403 및 재시도로 해결되지 않는 기타 4xx는 자동 재연결하지 않습니다. 레이아웃 해제·로그아웃·관찰된 세션/Workspace 변경 시 연결과 타이머를 정리합니다. 연결 오류는 레이아웃의 한 상태 안내에 표시합니다.

회귀 테스트: `npm test` (Node 내장 runner + 기존 Axios, Mock 기반, 운영 요청 없음). 기존 lint/typecheck 명령은 없습니다. 품질 기준이나 lockfile은 변경하지 않습니다. 브라우저 확인은 로컬 Mock API를 사용하며 실제 운영 인증과 구분합니다.
