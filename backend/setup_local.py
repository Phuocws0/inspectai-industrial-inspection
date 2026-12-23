"""Create local PostgreSQL configuration without embedding credentials in source."""
from pathlib import Path
import secrets

root = Path(__file__).resolve().parent.parent
path = root / '.env'
if path.exists():
    print('Existing .env preserved. Use docker compose up -d db to start PostgreSQL.')
else:
    password = secrets.token_urlsafe(30)
    with path.open('x') as handle:
        handle.write(
            'POSTGRES_DB=inspectai\nPOSTGRES_USER=inspectai\n'
            f'POSTGRES_PASSWORD={password}\nPOSTGRES_PORT=55432\nAPI_PORT=8000\n'
            f'DATABASE_URL=postgresql://inspectai:{password}@127.0.0.1:55432/inspectai\n'
            'INSPECTAI_CORS_ORIGINS=http://localhost:8081,http://127.0.0.1:8081\n'
        )
    path.chmod(0o600)
    print('Created ignored .env with a generated database password. No credentials printed.')
