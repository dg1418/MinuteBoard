# MinuteBoard 백엔드

NestJS 11과 TypeScript로 작성한 MinuteBoard 서버입니다. 기본 개발 주소는 `http://127.0.0.1:3000`입니다. 같은 서버에서 프런트 정적 파일과 `/api/v1` API를 제공합니다.

## 개발 실행

Node.js 20.19 이상과 npm, Docker Compose를 사용합니다. 별도로 설치한 PostgreSQL 16을 사용할 때는 Compose 실행을 생략하고 `DATABASE_URL`을 해당 DB에 맞춥니다.

```sh
cd backend
npm ci
cp -n .env.example .env
docker compose up -d --wait
npx prisma generate
npx prisma migrate deploy
npm run start:dev
```

[http://127.0.0.1:3000](http://127.0.0.1:3000)을 열면 서버에 연결된 화면을 사용할 수 있습니다. 프로젝트 스냅샷은 `GET /api/v1/projects/quantum-engine-v3`에서 확인합니다. 프로젝트의 첫 요청에서 빈 프로젝트를 만듭니다. 브라우저에서 파일을 직접 열어 사용하던 로컬 데이터와 PostgreSQL 데이터는 각 저장소에서 관리됩니다.

서버는 시작할 때 `backend/.env`를 읽습니다. 실행 환경에 이미 설정된 값이 우선합니다. `.env`를 변경한 뒤에는 개발 서버를 다시 시작합니다. 서버는 기본적으로 루프백 주소에 바인딩합니다. `PORT`와 `HOST`는 실행 환경 변수로 지정할 수 있습니다. Compose의 DB 비밀번호는 로컬 개발용입니다. 프로젝트와 사용자 관계는 [백엔드 설계](ARCHITECTURE.md)에 정리되어 있습니다.

## 구현 범위

- 메인 화면에서 Google·카카오 로그인, 개인·워크스페이스 프로젝트 생성, 초대 알림과 내 업무 확인
- 가입자에게 내부 알림, 미가입자에게 이메일 초대, 이메일 검증 후 공통 수락·거절 처리
- 프로젝트별 URL과 사용자 세션 기반 REST·WebSocket 접근 제어

- 프로젝트 스냅샷, 회의록 생성·수정·삭제, 업무 생성·수정·삭제
- 네이티브 WebSocket 회의 채팅. 메시지 전송·수정·삭제 시 저장 후 같은 회의의 접속자에게 전달
- 저장된 회의록의 Gemini 또는 샘플 분석, 선택 변경안 승인 또는 전체 거부
- 프로젝트 단위 PostgreSQL 잠금으로 동시 변경을 직렬화하고, 업무 카드·이력·분석 처리 상태를 한 트랜잭션에서 기록
- 회의록과 업무 버전 확인, 승인 재요청 차단, 충돌 시 HTTP `409`
- NestJS가 제공하는 화면에서 API 모드 자동 설정. Chrome AI를 선택하면 회의 요약은 브라우저에서 실행

프로젝트 작업에 사용하는 Prisma 모델은 `Project`, `Meeting`, `Task`, `TaskHistory`, `Analysis`입니다. `User`, `OAuthIdentity`, `ProjectMember`, `Team`, `TeamMember`의 관계도 마이그레이션에 포함되어 있습니다. 프로젝트 작업에서 각 레코드의 ID와 프로젝트 연결은 컬럼으로, 화면과 교환하는 업무·회의록 세부 값은 JSONB로 저장합니다. 검증과 샘플 분석 규칙은 `frontend/workspace.js`를 로컬 모드와 공유합니다. 백엔드를 배포할 때 `frontend/`도 저장소 구조에 맞춰 함께 배치합니다.

HTTP 라우트는 `projects/`, `meetings/`, `tasks/`, `analyses/` 모듈에 있습니다. `chat/` 모듈은 같은 주소의 `/ws/chat`에서 프로젝트와 회의별 구독 및 메시지 변경을 처리합니다. 변경을 저장한 뒤 이벤트를 전송하고, 재연결한 클라이언트에는 최신 회의 데이터를 전달합니다. 로그인한 프로젝트에서는 사용자 프로필의 표시 이름을 사용합니다.

요청·응답 형식은 [프런트엔드 API 계약](../frontend/README.md#백엔드-연동-계약)을 참고하세요. 기존 보드 API는 `/api/v1/projects/{projectId}` 아래에서 동일한 요청·응답 형식을 사용합니다.

개발 모드와 디버그 모드는 `.nest-dev/`에 컴파일합니다. 일반 빌드와 운영 실행은 `dist/`를 사용합니다.

## 소셜 로그인과 메일 설정

`backend/.env.example`의 설정을 `backend/.env`에 추가한 뒤 마이그레이션을 적용하고 서버를 다시 시작합니다. `APP_ORIGIN`에는 브라우저에서 실제 접속하는 주소를 지정합니다. 원격 사용자가 초대 링크를 열 수 있도록 배포 환경에서는 공개 HTTPS 주소를 사용합니다.

| 서비스 | 환경 변수 및 등록 값 |
| --- | --- |
| Google | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`. 웹 애플리케이션의 콜백 URI는 `{APP_ORIGIN}/api/v1/auth/google/callback` |
| 카카오 | `KAKAO_CLIENT_ID`에는 REST API 키, `KAKAO_CLIENT_SECRET`에는 활성화한 Client Secret. 콜백 URI는 `{APP_ORIGIN}/api/v1/auth/kakao/callback`. 카카오 로그인과 필요한 프로필·이메일 동의 항목을 설정 |
| Resend | `RESEND_API_KEY`, 인증된 도메인의 발신 주소 `MAIL_FROM` |
| Gmail SMTP | `MAIL_PROVIDER=gmail`, 발신 Gmail 주소 `GMAIL_USER`, Google 앱 비밀번호 `GMAIL_APP_PASSWORD` |

소규모 초대 테스트에서 Gmail을 쓰려면 발신 Google 계정의 2단계 인증을 켜고 앱 비밀번호를 발급해 `.env`에 넣습니다. Gmail 주소가 발신자가 됩니다. 배포 환경에서도 서버에 같은 환경 변수를 설정하고 Gmail SMTP 연결이 허용되는지 확인합니다. `MAIL_PROVIDER`를 생략하면 Resend를 사용합니다. [Google 앱 비밀번호 안내](https://support.google.com/mail/answer/185833)

로그인 후 계정 영역에서 다른 로그인 제공자를 같은 사용자에 연결할 수 있습니다. 제공자가 인증된 이메일을 반환하지 않으면 이메일 인증 메일을 보내 확인합니다. 워크스페이스 소유자·관리자는 프로젝트를 만들고 멤버를 초대할 수 있습니다. 프로젝트 소유자는 팀원에게 PM 역할을 부여할 수 있고 PM은 회의록·메시지 관리와 개인 프로젝트 초대를 할 수 있습니다. 기존 공개 데모는 `/projects/quantum-engine-v3`에서 열 수 있습니다.

## 서버 LLM 연동 지점

`POST /api/v1/projects/quantum-engine-v3/meetings/{id}/analysis`가 저장된 회의 버전을 분석하고 결과를 `Analysis`에 보관합니다. `backend/.env`에 `GEMINI_API_KEY`를 설정한 뒤 서버를 재시작하면 Gemini를 사용합니다. 기본 모델은 `gemini-3.5-flash-lite`이며 `GEMINI_MODEL`로 변경할 수 있습니다. `MINUTEBOARD_ANALYSIS_ENGINE=sample`은 샘플 분석을 명시적으로 선택합니다. 키 없이 엔진을 지정하지 않으면 샘플 모드가 동작합니다. 이전 설정에 `MINUTEBOARD_ANALYSIS_ENGINE=gpt`가 있으면 `gemini`로 바꿉니다. 화면에서 Chrome AI를 선택한 경우에는 브라우저 요약을 실행합니다. [Google AI Studio에서 API 키 발급](https://aistudio.google.com/apikey)

Gemini 모드는 저장된 회의 대화와 프로젝트 업무 필드를 Gemini API에 전송합니다. 백엔드는 구조화 응답에서 근거와 작업 ID를 검증하고, DB 값으로 변경 전후 및 버전 정보를 조립합니다. 모델 호출 동안 PostgreSQL 잠금을 유지하지 않으며, 응답 후 최신 회의·업무를 다시 검증하고 결과를 저장합니다. 기존 검토 화면에서 승인한 변경만 보드와 이력에 반영됩니다.

타입 계약은 `src/analyses/analysis.contract.ts`에 있습니다. [LLM 입력과 평가 사례](../LLM/README.md)

## 저장된 회의록과 MCP 연결

완료된 분석은 PostgreSQL에 저장됩니다. 회의 화면을 다시 열면 최신 저장본을 보여주며, 재분석에 성공하면 최신 저장본이 바뀝니다. 이전 분석이 다룬 채팅 버전과 현재 버전이 다르면 이를 표시합니다. Chrome AI 요약도 서버 모드에서는 같은 저장소를 사용합니다.

MCP는 프로젝트·칸반·저장 회의록 조회와 업무 생성·수정을 제공합니다. 삭제와 AI 제안 승인에는 기존 UI를 사용합니다.

1. 배포 서버에 공개 HTTPS `APP_ORIGIN`, `MCP_CLIENT_ID`, 임의의 32자 이상 `MCP_CLIENT_SECRET`을 설정합니다. `MCP_REDIRECT_URI`는 ChatGPT 등록 화면에서 안내하는 콜백 주소로 설정합니다. 현재 안정 콜백을 사용하는 연결의 예는 `https://chatgpt.com/connector_platform_oauth_redirect`입니다. [OpenAI OAuth 안내](https://developers.openai.com/plugins/build/auth#redirect-url)
2. 마이그레이션을 적용하고 서버를 재시작합니다. ChatGPT Plugins에서 커스텀 MCP 서버를 만들고 `{APP_ORIGIN}/mcp`와 OAuth의 고정 클라이언트 ID·Secret을 입력합니다. [커스텀 MCP 연결 안내](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)
3. MinuteBoard에 로그인하고 권한을 승인합니다. Dot에 커스텀 앱이 노출되는지는 계정 환경에 따라 확인해야 합니다. 연결을 끊으려면 MinuteBoard 내 계정에서 **AI 연결 해제**를 누릅니다.

## 빌드 및 테스트

```sh
npm run build
npm test -- --runInBand
npm run test:e2e -- --runInBand
```

PostgreSQL 통합 테스트에는 두 웹소켓 클라이언트 간 메시지 전달·수정·삭제와 REST에서의 저장 확인이 포함됩니다. 이 테스트는 전용 테스트 DB에 마이그레이션을 적용한 뒤 실행합니다. 테스트가 업무와 이력 데이터를 생성하므로 개발 데이터가 있는 DB와 분리하세요.

```sh
DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/minuteboard_test npx prisma migrate deploy
DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/minuteboard_test RUN_DATABASE_TESTS=1 npm run test:e2e -- --runInBand
```
