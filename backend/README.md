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

서버는 시작할 때 `backend/.env`를 읽습니다. 실행 환경에 이미 설정된 값이 우선합니다. `.env`를 변경한 뒤에는 개발 서버를 다시 시작합니다. 서버는 기본적으로 루프백 주소에 바인딩합니다. `PORT`와 `HOST`는 실행 환경 변수로 지정할 수 있습니다. Compose의 DB 비밀번호는 로컬 개발용입니다. 프로젝트 API의 로그인 및 권한 검증은 구축 예정입니다. 프로젝트와 사용자 관계는 [백엔드 설계](ARCHITECTURE.md)에 정리되어 있습니다.

## 구현 범위

- 프로젝트 스냅샷, 회의록 생성·수정·삭제, 업무 생성·수정·삭제
- 네이티브 WebSocket 회의 채팅. 메시지 전송·수정·삭제 시 저장 후 같은 회의의 접속자에게 전달
- 저장된 회의록의 Gemini 또는 샘플 분석, 선택 변경안 승인 또는 전체 거부
- 프로젝트 단위 PostgreSQL 잠금으로 동시 변경을 직렬화하고, 업무 카드·이력·분석 처리 상태를 한 트랜잭션에서 기록
- 회의록과 업무 버전 확인, 승인 재요청 차단, 충돌 시 HTTP `409`
- NestJS가 제공하는 화면에서 API 모드 자동 설정. Chrome AI를 선택하면 회의 요약은 브라우저에서 실행

프로젝트 작업에 사용하는 Prisma 모델은 `Project`, `Meeting`, `Task`, `TaskHistory`, `Analysis`입니다. `User`, `OAuthIdentity`, `ProjectMember`, `Team`, `TeamMember`의 관계도 마이그레이션에 포함되어 있습니다. 프로젝트 작업에서 각 레코드의 ID와 프로젝트 연결은 컬럼으로, 화면과 교환하는 업무·회의록 세부 값은 JSONB로 저장합니다. 검증과 샘플 분석 규칙은 `frontend/workspace.js`를 로컬 모드와 공유합니다. 백엔드를 배포할 때 `frontend/`도 저장소 구조에 맞춰 함께 배치합니다.

HTTP 라우트는 `projects/`, `meetings/`, `tasks/`, `analyses/` 모듈에 있습니다. `chat/` 모듈은 같은 주소의 `/ws/chat`에서 회의별 구독과 메시지 변경을 처리합니다. 변경을 저장한 뒤 이벤트를 전송하고, 재연결한 클라이언트에는 최신 회의 데이터를 전달합니다. 현재 채팅의 표시 이름은 각 사용자가 입력합니다.

요청·응답 형식은 [프런트엔드 API 계약](../frontend/README.md#백엔드-연동-계약)을 참고하세요. 소셜 로그인, 프로젝트 생성 화면, 회원·팀 관리 API와 권한 검증은 후속 범위입니다.

개발 모드와 디버그 모드는 `.nest-dev/`에 컴파일합니다. 일반 빌드와 운영 실행은 `dist/`를 사용합니다.

## 서버 LLM 연동 지점

`POST /api/v1/projects/quantum-engine-v3/meetings/{id}/analysis`가 저장된 회의 버전을 분석하고 결과를 `Analysis`에 보관합니다. `backend/.env`에 `GEMINI_API_KEY`를 설정한 뒤 서버를 재시작하면 Gemini를 사용합니다. 기본 모델은 `gemini-3.5-flash-lite`이며 `GEMINI_MODEL`로 변경할 수 있습니다. `MINUTEBOARD_ANALYSIS_ENGINE=sample`은 샘플 분석을 명시적으로 선택합니다. 키 없이 엔진을 지정하지 않으면 샘플 모드가 동작합니다. 이전 설정에 `MINUTEBOARD_ANALYSIS_ENGINE=gpt`가 있으면 `gemini`로 바꿉니다. 화면에서 Chrome AI를 선택한 경우에는 브라우저 요약을 실행합니다. [Google AI Studio에서 API 키 발급](https://aistudio.google.com/apikey)

Gemini 모드는 저장된 회의 대화와 프로젝트 업무 필드를 Gemini API에 전송합니다. 백엔드는 구조화 응답에서 근거와 작업 ID를 검증하고, DB 값으로 변경 전후 및 버전 정보를 조립합니다. 모델 호출 동안 PostgreSQL 잠금을 유지하지 않으며, 응답 후 최신 회의·업무를 다시 검증하고 결과를 저장합니다. 기존 검토 화면에서 승인한 변경만 보드와 이력에 반영됩니다.

타입 계약은 `src/analyses/analysis.contract.ts`에 있습니다. [LLM 입력과 평가 사례](../LLM/README.md)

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
