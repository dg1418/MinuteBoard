# MinuteBoard 배포

## 구성

첫 팀 테스트 배포는 Linux x86_64 EC2 한 대에서 Docker Compose로 실행한다. Caddy가 공개 HTTPS와 WebSocket을 처리하고, NestJS가 프런트·REST·MCP를 같은 주소에서 제공한다. PostgreSQL과 NestJS 포트는 Compose 내부에서 사용한다. PostgreSQL 데이터와 Caddy 인증서는 각 Docker 볼륨에 저장한다.

- GitHub Actions의 **MinuteBoard CI**는 PR과 `main` 푸시에서 프런트 테스트, NestJS 빌드, 유닛 테스트, 임시 PostgreSQL 통합 테스트를 실행한다.
- **Deploy MinuteBoard to EC2**는 `main`에서 수동 실행한다. CI를 통과한 커밋의 이미지를 빌드해 SSH로 서버에 전송한다. 서버에서 DB 백업, 마이그레이션, 컨테이너 갱신과 공개 HTTPS 상태 확인을 실행한다.

## 서버 최초 준비

1. Docker Engine, Compose v2, `curl`, `flock`을 사용할 수 있는 Linux x86_64 EC2를 준비한다. 안정적인 퍼블릭 주소에 `APP_DOMAIN`의 DNS를 연결한다.
2. 보안 그룹에서 서비스에 TCP 80·443을 허용한다. 배포용 SSH는 사용할 GitHub Actions 러너가 접근할 수 있어야 한다. 개발 DB 포트 5432와 앱 포트 3000은 공개하지 않는다. 고정된 러너 네트워크를 사용하는 환경에서는 SSH 접근 범위를 그 네트워크로 제한한다.
3. 서버의 배포 사용자에게 Docker 실행 권한을 주고 배포용 공개 키를 등록한다. 배포 사용자의 홈에 `~/minuteboard/.env.production`을 만들고 권한을 `600`으로 설정한다. [환경 변수 예제](deploy/.env.production.example)
4. `APP_DOMAIN`에는 프로토콜과 경로를 제외한 호스트 이름을 쓴다. 강한 URL 안전 문자열을 `POSTGRES_PASSWORD`에 설정하고 동일한 값을 `DATABASE_URL`의 비밀번호에도 넣는다. Compose 내부 DB 호스트는 `postgres`다.

서버의 공개 주소가 `https://minute.example.com`이라면 Google·카카오 콜백도 각각 `https://minute.example.com/api/v1/auth/google/callback`, `https://minute.example.com/api/v1/auth/kakao/callback`으로 등록한다. Gmail은 발신 계정과 앱 비밀번호를 서버에 넣고 호스팅의 SMTP 연결을 확인한다. Gemini와 MCP 설정은 해당 기능을 사용할 때 추가한다. [MCP OAuth 설정](backend/README.md#저장된-회의록과-mcp-연결)

## GitHub Actions 설정

GitHub 저장소의 **Settings → Environments → production**에 다음 값을 설정한다.

| 종류 | 이름 | 값 |
| --- | --- | --- |
| Variable | `DEPLOY_HOST` | EC2 SSH 호스트 |
| Variable | `DEPLOY_USER` | 서버의 배포 사용자 |
| Secret | `DEPLOY_SSH_KEY` | 전용 SSH 개인 키 |
| Secret | `DEPLOY_KNOWN_HOSTS` | 서버에서 직접 확인한 호스트 키와 일치하는 OpenSSH known_hosts 행 |

워크플로 파일을 `main`에 반영한 뒤 **Actions → Deploy MinuteBoard to EC2 → Run workflow**를 선택한다. 앱과 OAuth 비밀값, 메일 비밀번호, DB 비밀번호는 서버의 환경 파일에서 관리한다.

## 상태 확인과 복구

- `https://<APP_DOMAIN>/healthz`가 `{"status":"ok"}`를 반환하면 앱이 PostgreSQL에 연결된 상태다. 이후 로그인, WebSocket 채팅, 초대 링크와 MCP 연결은 실제 서비스 주소에서 확인한다.
- 서버의 `~/minuteboard/current`는 마지막으로 HTTPS 상태 확인을 통과한 배포를 가리킨다. DB 백업은 `~/minuteboard/backups`에 기록된다.
- 새 컨테이너 또는 HTTPS 확인이 실패하면 이전 릴리스가 있는 경우 앱 이미지를 복원한다. 적용된 DB 마이그레이션은 유지된다. 이전 이미지와 마이그레이션이 호환되지 않으면 백업으로 별도 복구해야 한다.
- 한 대에 앱과 DB를 함께 올리는 팀 테스트 구성이다. 서버 장애에 대비해 필요한 DB 백업은 서버 밖에 보관하고, 사용이 끝난 이미지·릴리스·백업의 보존 기간을 정한다.

## Codex GitHub MCP

GitHub 공식 원격 MCP를 Codex에 등록하려면 `codex mcp add github --url https://api.githubcopilot.com/mcp/ --bearer-token-env-var GITHUB_PAT_TOKEN`을 사용한다. Windows 사용자 환경 변수 `GITHUB_PAT_TOKEN`에 이 저장소에 필요한 권한만 가진 GitHub PAT를 저장한 후 VS Code를 다시 시작한다. GitHub MCP의 PAT는 Codex에서 GitHub를 조회하거나 관리할 때 사용한다. 배포 워크플로는 GitHub Actions의 저장소 권한과 별도 SSH 자격 증명을 사용한다. [GitHub 공식 Codex MCP 설치 안내](https://github.com/github/github-mcp-server/blob/main/docs/installation-guides/install-codex.md)

## ChatGPT Sites

Sites는 화면 시안이나 가벼운 데모를 공유할 때 사용할 수 있다. 현재 MinuteBoard가 필요한 NestJS 런타임, PostgreSQL, WebSocket 채팅, 소셜 로그인과 MCP OAuth가 모두 지원되는지는 별도 확인이 필요하다. 이 저장소의 전체 기능을 검증하는 배포는 위 Docker 구성으로 진행한다. [ChatGPT Sites 지원 범위](https://help.openai.com/en/articles/20001339-creating-and-using-chatgpt-sites)
