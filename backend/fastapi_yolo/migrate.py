"""Apply schema migrations as an explicit deployment step."""
import os
from dotenv import load_dotenv
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool
try:
    from .migration_runner import migrate
except ImportError:
    from migration_runner import migrate


def main():
    load_dotenv()
    with ConnectionPool(os.environ['DATABASE_URL'],min_size=1,max_size=1,kwargs={'row_factory':dict_row}) as pool:
        pool.wait(timeout=20)
        migrate(pool)
        with pool.connection() as db:
            print('Schema version:',db.execute('SELECT MAX(version) AS version FROM workspace_schema').fetchone()['version'])


if __name__=='__main__':main()
