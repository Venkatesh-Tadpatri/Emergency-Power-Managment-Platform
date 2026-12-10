import base64

from fastapi import APIRouter, Body, Depends, File, HTTPException, UploadFile, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.auth.permissions import can_manage_resellers, can_view_reseller
from app.crud import reseller as crud
from app.database import get_db
from app.models.user import User
from app.models.company import Customer
from app.schemas.reseller import ResellerCreate, ResellerRead, ResellerUpdate

router = APIRouter(prefix="/api/resellers", tags=["resellers"])


class ResellerDeleteRequest(BaseModel):
    replacement_reseller_id: str | None = None


def _can_manage_branding(user: User, reseller_id: str) -> bool:
    return can_manage_resellers(user) or (
        user.role == "reseller_admin" and user.reseller_id == reseller_id
    )


@router.get("", response_model=list[ResellerRead], response_model_exclude={"__all__": {"logo_data"}})
def list_resellers(
    db: Session = Depends(get_db), user: User = Depends(get_current_user)
):
    all_resellers = crud.list_resellers(db)
    return [r for r in all_resellers if can_view_reseller(user, db, r.id)]


@router.post("", response_model=ResellerRead, status_code=status.HTTP_201_CREATED)
def create_reseller(
    data: ResellerCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if not can_manage_resellers(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "only superadmin can manage resellers")
    if crud.get_reseller_by_name(db, data.name):
        raise HTTPException(status.HTTP_409_CONFLICT, "a reseller with the same name already exists")
    return crud.create_reseller(db, data)


@router.get("/{reseller_id}", response_model=ResellerRead)
def get_reseller(
    reseller_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)
):
    reseller = crud.get_reseller(db, reseller_id)
    if not reseller or not can_view_reseller(user, db, reseller_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "reseller not found")
    return reseller


@router.patch("/{reseller_id}", response_model=ResellerRead)
def update_reseller(
    reseller_id: str,
    data: ResellerUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if not can_manage_resellers(user):
        if not _can_manage_branding(user, reseller_id):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "not allowed to manage this reseller")
        supplied = data.model_dump(exclude_unset=True)
        if set(supplied) - {"show_logo_on_reports"}:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "reseller admins can only update branding preferences")
    reseller = crud.get_reseller(db, reseller_id)
    if not reseller:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "reseller not found")
    if data.name is not None and crud.get_reseller_by_name(db, data.name, exclude_id=reseller_id):
        raise HTTPException(status.HTTP_409_CONFLICT, "a reseller with the same name already exists")
    return crud.update_reseller(db, reseller, data)


@router.post("/{reseller_id}/logo", response_model=ResellerRead)
async def upload_reseller_logo(
    reseller_id: str,
    logo: UploadFile = File(...),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if not _can_manage_branding(user, reseller_id):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "not allowed to manage this reseller branding")
    reseller = crud.get_reseller(db, reseller_id)
    if not reseller:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "reseller not found")
    if logo.content_type not in {"image/png", "image/jpeg"}:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "logo must be a PNG or JPEG image")
    content = await logo.read()
    if not content or len(content) > 2 * 1024 * 1024:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "logo must be smaller than 2 MB")
    reseller.logo_data = f"data:{logo.content_type};base64,{base64.b64encode(content).decode('ascii')}"
    db.commit()
    db.refresh(reseller)
    return reseller


@router.delete("/{reseller_id}/logo", response_model=ResellerRead)
def remove_reseller_logo(
    reseller_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)
):
    if not _can_manage_branding(user, reseller_id):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "not allowed to manage this reseller branding")
    reseller = crud.get_reseller(db, reseller_id)
    if not reseller:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "reseller not found")
    reseller.logo_data = None
    db.commit()
    db.refresh(reseller)
    return reseller


@router.delete("/{reseller_id}", response_model=ResellerRead)
def archive_reseller(
    reseller_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)
):
    if not can_manage_resellers(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "only superadmin can manage resellers")
    reseller = crud.get_reseller(db, reseller_id)
    if not reseller:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "reseller not found")
    return crud.archive_reseller(db, reseller)


@router.post("/{reseller_id}/unarchive", response_model=ResellerRead)
def unarchive_reseller(
    reseller_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)
):
    if not can_manage_resellers(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "only superadmin can manage resellers")
    reseller = crud.get_reseller(db, reseller_id)
    if not reseller:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "reseller not found")
    return crud.unarchive_reseller(db, reseller)


@router.delete("/{reseller_id}/permanent", status_code=status.HTTP_204_NO_CONTENT)
def delete_reseller_permanently(
    reseller_id: str, data: ResellerDeleteRequest | None = Body(default=None), db: Session = Depends(get_db), user: User = Depends(get_current_user)
):
    if not can_manage_resellers(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "only superadmin can manage resellers")
    reseller = crud.get_reseller(db, reseller_id)
    if not reseller:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "reseller not found")
    customers = db.query(Customer).filter(Customer.reseller_id == reseller_id).all()
    if customers:
        raise HTTPException(status.HTTP_409_CONFLICT, "Move this reseller's customers to another reseller before deleting it.")
    try:
        crud.delete_reseller(db, reseller)
    except ValueError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc


@router.post("/{reseller_id}/move-customers")
def move_reseller_customers(
    reseller_id: str,
    data: ResellerDeleteRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if not can_manage_resellers(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "only superadmin can manage resellers")
    reseller = crud.get_reseller(db, reseller_id)
    replacement_id = data.replacement_reseller_id
    if not reseller:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "reseller not found")
    if not replacement_id or replacement_id == reseller_id:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Select a different replacement reseller.")
    replacement = crud.get_reseller(db, replacement_id)
    if not replacement or replacement.status == "archived":
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Select an active replacement reseller.")
    customers = db.query(Customer).filter(Customer.reseller_id == reseller_id).all()
    customer_ids = [customer.id for customer in customers]
    site_count = sum(len(customer.sites) for customer in customers)
    system_count = sum(len(customer.systems) for customer in customers)
    user_query = db.query(User).filter((User.reseller_id == reseller_id) | User.company_id.in_(customer_ids or ["__none__"]))
    for customer in customers:
        customer.reseller_id = replacement_id
    user_count = user_query.update({User.reseller_id: replacement_id}, synchronize_session=False)
    db.commit()
    return {"moved_customers": len(customers), "moved_sites": site_count, "moved_systems": system_count, "moved_users": user_count, "replacement_reseller_id": replacement_id}
