from app.models.company import Company
from app.models.reseller import Reseller
from app.models.site import Site
from app.models.system import System
from app.models.user import User
from app.routers import platform_settings
from tests.test_operational_device_sync import make_db


def test_settings_inventory_excludes_archived_rows_and_active_children_of_archived_parents(monkeypatch):
    db, _system, _panel = make_db()

    archived_reseller = Reseller(name="Archived reseller", status="archived")
    db.add(archived_reseller)
    db.flush()
    hidden_customer = Company(name="Hidden customer", reseller_id=archived_reseller.id, status="active")
    db.add(hidden_customer)
    db.flush()
    hidden_site = Site(name="Hidden site", customer_id=hidden_customer.id, status="active")
    db.add(hidden_site)
    db.flush()
    db.add(System(name="Hidden system", company_id=hidden_customer.id, site_id=hidden_site.id, archived=False))

    active_reseller = db.query(Reseller).filter(Reseller.status != "archived").first()
    archived_customer = Company(name="Archived customer", reseller_id=active_reseller.id, status="archived")
    db.add(archived_customer)
    db.flush()
    customer_site = Site(name="Customer child site", customer_id=archived_customer.id, status="active")
    db.add(customer_site)
    db.flush()
    db.add(System(name="Customer child system", company_id=archived_customer.id, site_id=customer_site.id, archived=False))

    active_customer = db.query(Company).filter(Company.status != "archived").first()
    archived_site = Site(name="Archived site", customer_id=active_customer.id, status="archived")
    db.add(archived_site)
    db.flush()
    db.add(System(name="Site child system", company_id=active_customer.id, site_id=archived_site.id, archived=False))
    db.commit()

    monkeypatch.setattr(platform_settings, "_influx_health", lambda: {"reachable": True})
    overview = platform_settings.settings_overview(db, User(email="root@example.com", role="superadmin"))

    assert overview["inventory"] | {"active_alarms": 0} == {
        "resellers": 1,
        "customers": 1,
        "sites": 1,
        "systems": 1,
        "active_alarms": 0,
    }
