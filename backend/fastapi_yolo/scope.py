"""Authorization policy shared by workspace, reporting and scheduling."""
from fastapi import HTTPException


def can_access(user, plant_id):
    return user['role'] == 'plant_manager' or plant_id in user.get('plantIds', [])


def require_plant(user, plant_id):
    if not can_access(user, plant_id):
        raise HTTPException(404, 'Resource not found in your authorized sites')


def scope_sql(user, column='plant_id'):
    if column not in ('plant_id', 'a.plant_id', 't.plant_id', 'i.plant_id'):
        raise ValueError('Invalid scope column')
    if user['role'] == 'plant_manager':
        return 'TRUE', ()
    return f'{column}=ANY(?)', (user.get('plantIds', []),)
