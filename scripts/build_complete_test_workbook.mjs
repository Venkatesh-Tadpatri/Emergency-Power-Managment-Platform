import fs from "node:fs/promises";
import { Workbook, SpreadsheetFile } from "@oai/artifact-tool";

const outDir = "outputs/application_testing";
const outFile = `${outDir}/Emergency_Power_Management_Complete_Test_Cases.xlsx`;
const wb = Workbook.create();
const test = wb.worksheets.add("Test Cases");
const summary = wb.worksheets.add("Coverage Summary");

const cases = [];
const add = (module, scenario, steps, expected, type="Functional", priority="High", remarks="") =>
  cases.push({module, scenario, steps, expected, type, priority, remarks});
const batch = (module, rows) => rows.forEach(r => add(module, ...r));

batch("Authentication", [
  ["Landing page loads for a signed-out visitor","Open the application in a clean browser session.","Public landing page loads without protected portal data.","Positive / UI","High"],
  ["Sign-in succeeds with valid credentials","Open Sign in; enter a valid active account and password; submit.","User is authenticated and the portal loads with the correct role and scope.","Positive / Integration","Critical"],
  ["Sign-in rejects an incorrect password","Enter a registered email with an incorrect password; submit.","Authentication is rejected with a safe error and no session is created.","Negative / Security","Critical"],
  ["Sign-in rejects an unknown email","Enter an unregistered email and any password; submit.","Authentication fails without revealing whether the account exists.","Negative / Security","High"],
  ["Required sign-in fields are validated","Leave email or password blank; submit.","Required-field messages appear and no request is completed.","Negative / Validation","High"],
  ["First-time login starts for an invited user","Open First-time login; enter the invited email; request a code.","Verification instructions are sent and a neutral confirmation appears.","Positive / Integration","Critical"],
  ["First-time login rejects an invalid or expired code","Start activation; enter an invalid or expired code.","Code is rejected and the account remains unactivated.","Negative / Security","High"],
  ["First-time login completes with a valid code and password","Verify the valid code; provide matching compliant passwords; submit.","Password is set, activation completes, and the user can sign in.","Positive / Integration","Critical"],
  ["First-time login validates password confirmation","Enter different password and confirmation values.","Mismatch is shown and activation is not completed.","Negative / Validation","High"],
  ["Forgot-password request succeeds","Open Forgot password; enter a registered email; submit.","A neutral reset confirmation is shown and reset instructions are issued.","Positive / Integration","Critical"],
  ["Forgot-password response prevents account enumeration","Submit an unregistered email.","Response does not disclose whether the email is registered.","Negative / Security","Critical"],
  ["Password reset succeeds with a valid token","Open a valid reset link; enter matching compliant passwords; submit.","Password changes and the new password permits login.","Positive / Integration","Critical"],
  ["Password reset rejects an invalid or expired token","Open an invalid/expired reset link and submit a new password.","Reset is rejected and the existing password remains valid.","Negative / Security","Critical"],
  ["Protected route redirects a signed-out visitor","While signed out, open a protected dashboard or system URL directly.","Visitor cannot see protected content and is routed to the public entry flow.","Security / Navigation","Critical"],
  ["Session survives a page refresh","Sign in; refresh a protected page.","Authenticated session and current access context are restored.","Positive / Regression","High"],
  ["Logout ends the session","Sign in; select Log out; use browser Back and reopen a protected URL.","Session ends and protected data cannot be reopened from history.","Security","Critical"],
  ["Deactivated user cannot authenticate","Deactivate a user; attempt login with that account.","Login is denied and no API data is accessible.","Negative / Security","Critical"],
]);

batch("Roles and Access", [
  ["Superadmin receives platform-wide access","Sign in as superadmin; inspect navigation and access multiple resellers/customers.","Platform hierarchy and administration features are available.","Authorization","Critical"],
  ["Reseller admin is restricted to its reseller","Sign in as reseller admin; attempt UI and direct URL access to another reseller.","Only assigned reseller data is visible; cross-reseller access is denied.","Authorization / Security","Critical"],
  ["Company admin is restricted to its customer","Sign in as company admin; attempt access to another company ID.","Only assigned customer sites, systems and records are returned.","Authorization / Security","Critical"],
  ["System operator with all-company scope sees all assigned-company systems","Sign in as an all-company system operator; browse sites and systems.","All active systems in the company are visible with operator actions.","Authorization","High"],
  ["Assigned-systems operator sees only selected systems","Assign a subset of systems; sign in as that operator.","Only assigned systems and their alarms/telemetry are visible.","Authorization / Security","Critical"],
  ["System viewer has read-only behavior","Sign in as system viewer; open systems, notes and administrative URLs.","Monitoring data is readable; mutation controls are hidden or rejected.","Authorization / Security","Critical"],
  ["Unassigned active account shows waiting state","Activate a user without assigning a role; sign in.","Portal explains that access assignment is pending and exposes no tenant data.","Authorization","High"],
  ["Device Administration is superadmin-only","As each non-superadmin role, open the device-administration URL directly.","User is redirected or denied; page and APIs remain protected.","Authorization / Security","Critical"],
  ["Role changes take effect after refresh/new request","Change an active user's role/scope; refresh that user's session.","Navigation and API scope match the new assignment without stale access.","Authorization / Regression","Critical"],
  ["Cross-tenant identifier tampering is rejected","Replace company/site/system IDs in URLs and API requests with out-of-scope IDs.","Server returns access denial/not found and leaks no foreign record details.","Security","Critical"],
]);

batch("Dashboard and Navigation", [
  ["Dashboard loads for an authorized user","Sign in with a role that has dashboard access; open Dashboard.","Dashboard loads without error and shows data permitted for that role.","Positive","High"],
  ["Dashboard counts match active records","Compare reseller/customer/site/system summaries with their active list pages.","Counts reconcile with active records within the user's scope.","Positive / Integration","High"],
  ["Archived records are excluded from active dashboard counts","Archive a record and compare dashboard/list counts.","Archived record is removed from active counts and appears only in archived views.","Regression / Requirement confirmation","High"],
  ["Dashboard handles an empty scope","Open Dashboard for a new customer or user with no assigned systems.","Helpful empty states display with no broken cards or false totals.","Boundary / UI","Medium"],
  ["Sidebar displays role-appropriate items","Compare sidebar items for superadmin, reseller admin, company admin, operator and viewer.","Each role sees only relevant destinations and labels.","UI / Authorization","High"],
  ["Sidebar context follows reseller to customer to site to system","Navigate down the hierarchy and then open monitoring destinations.","Breadcrumb and sidebar preserve the selected hierarchy context.","Navigation","High"],
  ["Sidebar back links return to the correct parent","From system, site and company contexts, use the sidebar back link.","Each link returns to the immediate authorized parent.","Navigation","High"],
  ["Sidebar active-system status reflects telemetry","Publish normal, emergency, alarm, test and offline conditions.","System indicator changes to the correct color/state.","Integration / MQTT","Critical"],
  ["Alarm badges match active unacknowledged scope","Create/acknowledge alarms and compare sidebar badges with alarm lists.","Badges update and count only relevant active alarms.","Integration","High"],
  ["Header breadcrumb navigation works","Open a deeply nested system; click each breadcrumb level.","Every breadcrumb routes to the correct authorized hierarchy page.","Navigation","Medium"],
  ["Global search returns scoped entity types","Search for reseller, customer, site, system and user names as permitted roles.","Matching permitted entities appear with correct labels and destinations.","Functional / Security","High"],
  ["Global search excludes out-of-scope entities","Search for a known entity outside the signed-in user's scope.","Foreign entity does not appear in results.","Security","Critical"],
  ["Header alarm preview opens and routes correctly","Open the notification control; select an alarm.","Preview shows scoped active alarms and selection opens the relevant alarm workspace.","Functional","High"],
  ["Profile menu and profile page show correct identity","Open the user menu and Profile.","Email, role, organization, scope and account status match the account.","UI / Integration","Medium"],
  ["Theme toggle persists","Switch light/dark theme; navigate and refresh.","Theme applies consistently and remains selected after refresh.","UI / Regression","Medium"],
]);

batch("Resellers", [
  ["Active reseller list loads","Open Active Resellers as superadmin.","All and only active resellers in scope are displayed.","Positive","High"],
  ["Create reseller with valid data","Select New Reseller; enter valid required and optional details; save.","Reseller is created once and appears in active lists/search.","CRUD / Positive","Critical"],
  ["Create reseller validates required fields","Submit the reseller form with required fields blank.","Inline validation blocks submission.","Negative / Validation","High"],
  ["Create reseller rejects duplicate identity data","Create a reseller using a conflicting name/code where uniqueness applies.","Conflict is explained and no duplicate record is created.","Negative / Validation","High"],
  ["Edit reseller details","Edit an active reseller's supported fields; save and reload.","Changes persist across cards, details and search.","CRUD","High"],
  ["Upload reseller logo","Upload a supported logo within size limits.","Logo saves and appears in reseller branding contexts without distortion.","File / Integration","Medium"],
  ["Reject invalid reseller logo","Upload an unsupported type or oversized file.","Upload is rejected with a useful message; existing logo is unchanged.","Negative / File validation","Medium"],
  ["Remove reseller logo","Delete an existing reseller logo and confirm.","Custom logo is removed and fallback branding appears.","CRUD","Medium"],
  ["Archive reseller cascades active visibility correctly","Archive a reseller containing customers/sites/systems.","Reseller leaves active views and dependent hierarchy is not presented as active.","Lifecycle / Integration","Critical"],
  ["Unarchive reseller restores it","Open Archived Resellers; restore a reseller.","Reseller returns to active views with retained data.","Lifecycle","High"],
  ["Permanent reseller deletion requires confirmation and authorization","Attempt permanent deletion from archived view with authorized and unauthorized roles.","Authorized confirmed deletion removes it; unauthorized request is denied.","Destructive / Security","Critical"],
]);

batch("Customers", [
  ["Active customer list respects reseller scope","Open customers globally and within a reseller.","Only active customers within the current scope are shown.","Positive / Authorization","High"],
  ["Create customer with valid data","Select New Customer; enter valid data and reseller; save.","Customer is created under the selected reseller.","CRUD / Positive","Critical"],
  ["Customer form validates required and malformed fields","Submit blanks and invalid email/phone/address values where applicable.","Validation identifies invalid fields and prevents save.","Negative / Validation","High"],
  ["Edit customer information","Update supported customer fields; save and reload.","Changes persist across customer, map, reports and navigation views.","CRUD","High"],
  ["Customer branding logo upload and replacement","Upload a valid logo, then replace it.","Latest logo appears in customer contexts and old content is replaced.","File / Integration","Medium"],
  ["Archive customer","Archive a customer with sites and systems.","Customer leaves active views and appears in the correct archived list.","Lifecycle","Critical"],
  ["Archived customer is excluded from active hierarchy","Search/navigation/dashboard after archiving a customer.","Archived customer and descendants do not appear as active choices.","Lifecycle / Regression","High"],
  ["Restore or recreate workflow follows supported customer lifecycle","Use available archived-customer recovery action, or verify absence if deletion-only is intended.","Behavior matches the product's supported lifecycle and retains data where restoration is offered.","Requirement confirmation","Medium"],
  ["Permanent customer deletion is protected","Attempt permanent deletion with dependencies and without privilege.","Confirmation and server authorization protect destructive action; result is consistent.","Destructive / Security","Critical"],
]);

batch("Sites and Systems", [
  ["Customer sites page loads and reconciles counts","Open a customer and compare site cards/counts with records.","Active sites and statistics are accurate.","Positive","High"],
  ["Create site with valid address and coordinates","Add a site with valid required details; save.","Site is created under the customer and can appear on maps.","CRUD / Positive","Critical"],
  ["Site validation rejects invalid input","Submit blank required fields and invalid coordinates.","Save is blocked with precise validation.","Negative / Validation","High"],
  ["Edit site details","Update site name/address/location; save and reload.","Changes persist in hierarchy, maps and reports.","CRUD","High"],
  ["Archive site","Archive a site that contains systems.","Site moves to archived view and is excluded from active navigation.","Lifecycle","Critical"],
  ["Permanent site deletion is protected","Attempt permanent deletion and confirm dependency/permission behavior.","Only authorized confirmed deletion succeeds without orphaned records.","Destructive / Security","Critical"],
  ["Site systems page loads","Open an active site.","Active systems display with correct names, types and operational states.","Positive","High"],
  ["Create system with valid data","Add a system to an active site; save.","System is created, receives an identifier and opens successfully.","CRUD / Positive","Critical"],
  ["System validation rejects missing or invalid fields","Submit incomplete system form or invalid ratings/configuration.","Validation blocks creation and identifies problems.","Negative / Validation","High"],
  ["Edit system metadata","Update supported system fields; save and reload.","Changes persist throughout navigation and reporting.","CRUD","High"],
  ["Archive system","Archive an active system.","System moves to Archived Systems and disappears from active monitoring lists.","Lifecycle","Critical"],
  ["Unarchive system","Restore an archived system.","System returns to active lists with device configuration retained.","Lifecycle","High"],
  ["Permanent system deletion removes dependent configuration safely","Permanently delete an archived system after confirmation.","System and dependent mappings are removed without stale UI/API records.","Destructive / Integration","Critical"],
]);

batch("Maps", [
  ["Platform map loads permitted sites","Open Map View as superadmin.","Map loads and shows geocoded sites across authorized scope.","Positive / Integration","High"],
  ["Reseller map is reseller-scoped","Open a reseller map and compare markers with reseller sites.","Only that reseller's active sites appear.","Authorization / UI","High"],
  ["Company map is customer-scoped","Open a company map.","Only active sites for the selected customer appear.","Authorization / UI","High"],
  ["Map marker opens the correct context","Select a marker and its navigation action.","Popup details are correct and navigation opens the corresponding site/customer.","Navigation","High"],
  ["Map search finds an authorized site","Search by site/customer name and select a result.","Map focuses the correct marker and context.","Functional","Medium"],
  ["Map search excludes archived/out-of-scope locations","Search for archived and foreign-scope sites.","They do not appear as active selectable results.","Security / Regression","High"],
  ["Missing coordinates are handled gracefully","Open a scope containing a site without coordinates.","Map remains usable and the missing-location record does not cause an error.","Boundary / UI","Medium"],
]);

batch("Users", [
  ["User directory lists assigned users","Open Users/Reseller Users/Customer Users as authorized admin.","Assigned users are listed with accurate role, scope and state.","Positive / Authorization","High"],
  ["New users tab separates unassigned accounts","Open New users.","Awaiting first login and ready-for-access users appear with correct state labels.","Functional","High"],
  ["Create/invite user with valid details","Enter valid first name, last name, email, country code and phone; send invite.","One user is created and invitation result is reported.","CRUD / Integration","Critical"],
  ["User name validation enforces supported characters and length","Test one-character, over-15-character, numeric and supported hyphen/apostrophe names.","Invalid names are rejected; supported names are accepted and normalized.","Negative / Validation","High"],
  ["Email validation rejects malformed email","Enter malformed addresses and submit.","Inline email validation blocks creation.","Negative / Validation","High"],
  ["Duplicate email is detected","Enter an email already used by an account.","Duplicate is reported and no second account is created.","Negative / Integration","Critical"],
  ["Phone validation follows selected country","Change country code; enter short, long and valid national numbers.","Digit rules update and only valid phone input is accepted.","Validation","High"],
  ["Resend invitation works for pending user","Select Resend email for a user awaiting first login.","A new activation communication is issued and success is shown.","Integration","High"],
  ["Assign company admin role","Assign Company Admin to an activated unassigned user.","Role saves and grants expected company-wide administration access.","Authorization / CRUD","Critical"],
  ["Assign operator with all-company scope","Assign System Operator and all-company scope.","User receives operator access to all active company systems.","Authorization / CRUD","Critical"],
  ["Assign operator/viewer to selected systems","Choose assigned scope and select systems; save.","Only selected systems are stored and accessible.","Authorization / CRUD","Critical"],
  ["Prevent invalid role assignment without required organization","Choose a role requiring reseller/company but leave assignment blank.","Save is blocked until all role prerequisites are supplied.","Negative / Validation","High"],
  ["Protect reseller admin uniqueness/lock rules","Attempt to reassign a locked reseller admin or assign a duplicate where prohibited.","Protected role rules are enforced with clear feedback.","Authorization / Validation","Critical"],
  ["Deactivate user","Deactivate an active non-protected user; confirm.","User is signed out/blocked while role and audit identity are retained.","Lifecycle / Security","Critical"],
  ["Reactivate user","Reactivate a deactivated user.","Existing role/scope is retained and login is restored.","Lifecycle","High"],
  ["Permanently delete eligible user","Delete an eligible user after confirmation.","Account and access assignments are removed; historical attribution is retained.","Destructive / Security","Critical"],
  ["Protected superadmin cannot be modified destructively","Attempt role edit, deactivation or deletion on protected superadmin.","Controls/actions are unavailable or server rejects the request.","Security","Critical"],
  ["User filtering and search work together","Apply role/status/reseller/company filters and a search term.","Rows match all active criteria; clearing filters restores the list.","Functional","Medium"],
]);

batch("Alarms", [
  ["Global alarm list loads scoped records","Open All Alarms for roles with different scopes.","Only permitted alarms load with accurate device, system, severity and time.","Positive / Authorization","Critical"],
  ["Reseller alarm view is scoped","Open reseller alarms and compare with underlying customer alarms.","Only alarms belonging to the reseller appear.","Authorization","High"],
  ["Company alarm view is scoped","Open company alarms.","Only that company's alarms appear.","Authorization","High"],
  ["Site alarm view is scoped","Open site alarms.","Only alarms from systems at that site appear.","Authorization","High"],
  ["Alarm filters return correct rows","Filter by status, severity, date, system and device where available.","Displayed alarms satisfy all selected criteria.","Functional","High"],
  ["Alarm acknowledgement succeeds","Acknowledge an active unacknowledged alarm.","Acknowledged user/time are stored and badges/lists update.","CRUD / Integration","Critical"],
  ["Duplicate acknowledgement is handled safely","Acknowledge the same alarm from two sessions.","Only one final acknowledgement is stored and UI resolves the conflict safely.","Concurrency / Regression","High"],
  ["Unauthorized viewer cannot acknowledge alarm","As read-only viewer, attempt UI/direct API acknowledgement.","Mutation is hidden or denied and alarm remains unchanged.","Authorization / Security","Critical"],
  ["Alarm workspace navigation preserves context","Open an alarm from header/sidebar/list and return.","Correct alarm and hierarchy context are shown.","Navigation","Medium"],
  ["Disable all system alarms","From a system, disable alarms with required confirmation/reason if present.","Disable state is visible and subsequent alarm handling follows the rule.","Functional / Integration","Critical"],
  ["Re-enable system alarms","Remove the system alarm disable.","Normal alarm processing and UI state resume.","Functional / Integration","Critical"],
  ["Disable alarm for an individual asset","Disable a selected device's alarms.","Only that asset is suppressed; other system assets remain monitored.","Functional / Integration","Critical"],
  ["MQTT fault state creates/displays the expected alarm","Publish a mapped fault/alarm status payload.","System/device status and alarm surfaces reflect the condition without cross-device leakage.","MQTT / Integration","Critical"],
]);

batch("On-Call", [
  ["On-call page shows current primary and secondary","Open a configured company On-Call page.","Current banner matches today's schedule.","Positive","High"],
  ["Add valid on-call shift","Create a shift with date, primary, optional secondary and shift label.","Shift is saved and weekly/current views update as applicable.","CRUD","High"],
  ["On-call form validates required fields","Submit without date, primary or shift.","Validation blocks save.","Negative / Validation","High"],
  ["Edit on-call shift","Change personnel/shift details and save.","Updated values persist and current banner recalculates.","CRUD","High"],
  ["Delete on-call shift","Delete a shift and confirm.","Shift is removed and fallback/not-configured states are correct.","CRUD","High"],
  ["Unauthorized role cannot manage on-call shifts","As a role without manage_oncall, attempt create/edit/delete through UI/API.","Schedule is read-only and mutations are denied.","Authorization / Security","Critical"],
  ["Pending acknowledgement section matches alarms","Create active unacknowledged alarms and open On-Call.","Pending table and counts reconcile with the scoped alarm list.","Integration","High"],
]);

batch("System Operations", [
  ["System details load with MQTT state","Open a mapped active system.","Header, normal/emergency state, MQTT live/offline status and equipment sections load.","Positive / Integration","Critical"],
  ["Normal utility operation renders correctly","Publish ATS normal-connected and generator-ready payloads with power readings.","System shows normal operation, ATS on utility and correct readings.","MQTT / Positive","Critical"],
  ["Emergency transition renders correctly","Publish utility loss, generator start and ATS emergency-connected sequence.","State transitions to emergency and affected equipment values update in order.","MQTT / Integration","Critical"],
  ["Return-to-normal renders correctly","Publish utility restoration, ATS normal transfer and generator stop.","System returns to normal without stale emergency indicators.","MQTT / Integration","Critical"],
  ["Generator alarm/fault renders correctly","Publish generator running+alarm or communication fault state.","Generator/system status and alarm presentation show the fault.","MQTT / Negative","Critical"],
  ["Stale or disconnected MQTT renders offline","Stop messages/broker and wait beyond freshness threshold.","System shows offline/stale state without inventing current history.","MQTT / Resilience","Critical"],
  ["Generator detail route shows selected generator","Open generator list/detail for a multi-generator system.","Correct generator metadata and matching telemetry are displayed.","Functional","High"],
  ["ATS detail route shows selected ATS","Open ATS list/detail for a multi-ATS system.","Correct ATS metadata, source position and matching power data are displayed.","Functional","High"],
  ["Equipment notes can be added by authorized user","Open equipment record; add a valid note.","Note persists with author, role and timestamp.","CRUD","High"],
  ["Viewer cannot add or delete equipment notes","As system viewer, attempt note mutations.","Notes remain readable but mutation is hidden/denied.","Authorization","Critical"],
  ["Authorized note deletion works within scope","Delete an eligible note and confirm.","Note is removed without affecting other equipment records.","CRUD / Authorization","High"],
  ["Equipment documents tab handles empty and populated states","Open documents for equipment with and without linked content.","Correct list or clear empty state appears without layout failure.","UI","Medium"],
]);

batch("One-Line and Test Workflow", [
  ["Saved one-line diagram loads","Open One-Line for a configured system.","Stored diagram structure and labels render correctly.","Positive / Integration","High"],
  ["One-line wizard saves valid configuration","As authorized role, create/edit diagram configuration and save.","Configuration persists and is rendered after reload.","CRUD","Critical"],
  ["Unauthorized role cannot edit one-line","As company operator/viewer, attempt to edit or call save API.","Diagram is read-only or access is denied.","Authorization / Security","Critical"],
  ["One-line handles missing configuration","Open One-Line on a new system.","Helpful setup/empty state appears with authorized action only.","Boundary / UI","Medium"],
  ["Test wizard opens from system","Select Test from the system equipment area.","Wizard opens with the correct system and configured equipment.","Functional","High"],
  ["Test workflow records valid steps/results","Complete the supported test sequence with valid inputs.","Progress and result are stored/displayed consistently.","Functional / Integration","Critical"],
  ["Canceling test workflow does not create a false completed test","Start then cancel/close the wizard.","No completed result/report is created and operational data remains unchanged.","Negative / Regression","High"],
]);

batch("Device Administration", [
  ["Administration filters hierarchy correctly","Select reseller, customer, site and system filters.","Each downstream selector/list contains only valid children.","Functional / Authorization","Critical"],
  ["Create monitoring panel","Add a panel with valid name, serial/location details.","Panel receives a unique panel MQTT ID and appears under the system.","CRUD","Critical"],
  ["Duplicate panel name is rejected","Create/edit a panel using an existing system panel name.","Inline duplicate validation prevents save.","Negative / Validation","High"],
  ["Edit monitoring panel","Update supported panel fields and save.","Changes persist without changing permanent identity unexpectedly.","CRUD","High"],
  ["Delete panel cascades configured devices safely","Delete a panel after reviewing confirmation.","Panel and its device/topic mappings are removed without stale routes.","Destructive / Integration","Critical"],
  ["Create generator in available slot","Add generator metadata and mapping to a free G slot.","Generator is registered under the panel and appears on system views.","CRUD","Critical"],
  ["Create ATS in available slot","Add ATS metadata and mapping to a free A slot.","ATS is registered under the panel and appears on system views.","CRUD","Critical"],
  ["Create power meter in available slot","Add meter metadata/mapping to a free M slot.","Meter is saved and linked to the intended measured asset.","CRUD","High"],
  ["Create fuel tank in available slot","Add fuel tank capacity/read mode/thresholds and mapping.","Tank is saved and appears in the panel fuel section.","CRUD","High"],
  ["Panel device limits are enforced","Fill configured generator/ATS/meter/tank slots and attempt one more.","Additional device cannot exceed platform panel limits.","Boundary / Validation","Critical"],
  ["Breaker ratings are validated","Enter trip amps greater than rating amps or invalid negative values.","Save is blocked with breaker-rating validation.","Negative / Validation","High"],
  ["Edit generator/ATS mapping and metadata","Change supported fields and save.","Device updates and topic registry stays synchronized.","CRUD / Integration","Critical"],
  ["Delete individual asset","Delete generator, ATS, meter or tank after confirmation.","Asset and topic ownership are removed without affecting neighboring devices.","Destructive / Integration","Critical"],
  ["Commissioning view reflects connection and sync state","Inspect new, connected, pending-change and in-sync panels.","Steps/status labels accurately reflect panel state.","Integration","High"],
  ["Push setup to PLC records activity","Modify panel configuration; select Push to PLC.","Push result is stored, sync state changes and activity history records actor/time/summary.","Integration","Critical"],
  ["Panel limit settings update is superadmin-protected","Change platform panel limits; test non-superadmin API access.","Valid superadmin changes persist; unauthorized changes are denied.","Authorization / Configuration","Critical"],
]);

batch("MQTT and Telemetry", [
  ["Backend connects to configured broker","Enable MQTT with correct broker/TLS/credentials; start backend.","Telemetry status reports connected with no connection error.","Integration","Critical"],
  ["Incorrect broker credentials are reported safely","Start with invalid MQTT credentials.","Backend remains stable and exposes a useful non-secret connection error.","Negative / Resilience","Critical"],
  ["Topic filter subscription receives expected topics","Publish inside and outside MQTT_TOPIC_FILTER.","Only subscribed messages are considered.","Integration","High"],
  ["Unique base topic maps to one device","Assign a unique base topic and publish STATUS/POWER.","Payload routes only to the mapped device/system.","Integration / Security","Critical"],
  ["Duplicate base topic is rejected","Assign an already-owned base topic to another device.","Save fails with duplicate-topic feedback.","Negative / Data integrity","Critical"],
  ["Generator STATUS CSV maps in documented order","Publish six valid CSV metrics to G1/STATUS.","Status word, oil, coolant, battery, fuel and hours map correctly.","MQTT / Mapping","Critical"],
  ["Generator POWER CSV maps all fourteen metrics","Publish fourteen values to G1/POWER.","Voltages, currents, kW, kVA, kVAR, Hz and PF map correctly.","MQTT / Mapping","Critical"],
  ["ATS STATUS maps status and timing","Publish three values to A1/STATUS.","ATS bit flags, time-to-bus and time-to-transfer are correct.","MQTT / Mapping","Critical"],
  ["Meter POWER maps ten electrical metrics","Publish ten values to M1/POWER.","Six voltages, three currents and kW map correctly to the ATS/meter owner.","MQTT / Mapping","Critical"],
  ["Fuel payload maps level and volume","Publish two valid values to a mapped F/FUEL topic.","Tank percent and volume update on the correct asset.","MQTT / Mapping","High"],
  ["JSON array payload is accepted","Publish the same valid metrics as a JSON array.","Values match equivalent CSV ingestion.","MQTT / Format","High"],
  ["JSON metrics object is accepted","Publish {metrics:[...]} with numeric strings and numbers.","Numeric values are converted and mapped correctly.","MQTT / Format","High"],
  ["JSON values object is accepted","Publish {values:[...]}.","Payload is accepted and mapped in the documented order.","MQTT / Format","High"],
  ["Malformed payload is ignored safely","Publish invalid JSON/non-numeric/incorrect structure.","No corrupt snapshot is created; error/warning is observable and service stays healthy.","Negative / Resilience","Critical"],
  ["Extra metrics do not shift known mappings","Publish more values than defined.","Known metrics map correctly and extras do not corrupt fields.","Boundary","Medium"],
  ["Short payload updates only supplied fields safely","Publish fewer metrics than defined.","Supplied valid fields update; absent fields are not misassigned.","Boundary","High"],
  ["Unmapped topic is ignored","Publish a valid payload to an unregistered base topic.","No system/device receives the data.","Security / Data isolation","Critical"],
  ["Cross-system topic isolation holds","Publish to a topic mapped in System A while viewing System B.","Only System A history/latest data changes.","Security / Data isolation","Critical"],
  ["STATUS and POWER merge into one latest device snapshot","Publish alternating STATUS and POWER messages.","Latest response retains both state/engine and electrical fields with power provenance.","Integration","Critical"],
  ["InfluxDB stores timestamped telemetry","Publish multiple messages over time; query history.","Distinct time-series points contain correct tags and field values.","Integration / Persistence","Critical"],
  ["Latest telemetry endpoint is system-scoped","Call latest for permitted and foreign system IDs.","Permitted device values return; foreign access is denied/no data leaks.","API / Security","Critical"],
  ["History range and aggregation work","Query multiple ranges/resolutions for known published samples.","Returned points fall inside the range and aggregates/status words are correct.","API / Analytics","High"],
  ["Broker reconnect resumes ingestion","Disconnect and restore the broker.","Status changes offline then reconnects automatically and new messages ingest.","Resilience","Critical"],
  ["Backend restart resumes safely","Publish data, restart backend, reconnect and publish again.","Service recovers without duplicate mapping or cross-system state.","Resilience / Regression","High"],
  ["Five-minute normal/emergency cycle is represented","Publish 5 min normal, transition, 5 min emergency, then restore normal.","UI, latest telemetry and history show the complete ordered operating cycle.","End-to-end / MQTT","Critical"],
]);

batch("Analytics", [
  ["Analytics overview loads scoped equipment","Open Analytics with company/site filters.","Only accessible equipment and current readings appear.","Positive / Authorization","High"],
  ["Analytics time-range controls update charts","Select each supported time range.","Queries/charts update to the selected period with correct labels.","Functional","High"],
  ["Generator analytics display engine/electrical trends","Open a generator analytics detail with known history.","Charts and statistics reflect stored generator metrics.","Integration","High"],
  ["ATS analytics display transfer/load trends","Open an ATS analytics detail.","Source/status and electrical trends match stored points.","Integration","High"],
  ["Analytics handles no telemetry","Open a new/unmapped device or empty date range.","Clear no-data state appears without misleading zeros or broken charts.","Boundary / UI","High"],
  ["Analytics ignores archived/out-of-scope devices","Archive a system and test scoped roles.","Unauthorized/inactive equipment is excluded from active analytics choices.","Security / Regression","High"],
  ["Status-word history is not averaged","Query a bucket spanning ATS/generator state changes.","Latest state word per bucket is used rather than a fractional average.","Data integrity","Critical"],
  ["Chart values reconcile with history API","Compare representative plotted points/statistics with API/Influx data.","Displayed values and units reconcile within expected rounding.","Integration / Data validation","Critical"],
]);

batch("Reports", [
  ["Company reports list loads scoped reports","Open Reports for a customer.","Only that customer's reports appear with correct type/date/system.","Positive / Authorization","High"],
  ["Report filters work","Apply date, type, system/branch and other supported filters.","Rows and summaries match all filters.","Functional","High"],
  ["Generator run report detail is correct","Open a known generator run report.","Duration, initiating ATS, load/profile and metadata match source data.","Integration","Critical"],
  ["ATS transfer report detail is correct","Open a known transfer report.","Transfer direction/times/branch and equipment values match source data.","Integration","Critical"],
  ["Single report PDF downloads","Download PDF from report detail.","A readable PDF downloads with correct customer/system/report content.","Export / Integration","Critical"],
  ["Analytical initiating-ATS PDF downloads","Generate the initiating ATS analytical PDF with filters.","PDF is generated and includes only filtered scoped records.","Export","High"],
  ["Analytical time-to-bus PDF downloads","Generate time-to-bus PDF with branch/limit options.","PDF values, exclusions and limit indicators match selected criteria.","Export","High"],
  ["Report access rejects foreign company/report ID","Modify URL/API report identifiers outside user scope.","Request is denied and no foreign report content/PDF is returned.","Security","Critical"],
  ["Reports handle empty result set","Choose a date/filter combination with no reports.","Clear empty state appears and export does not create misleading content.","Boundary / UI","Medium"],
]);

batch("Settings and Branding", [
  ["Platform settings page loads","Open Settings as permitted roles.","Role-appropriate settings and system status display.","Positive / Authorization","High"],
  ["MQTT/Influx overview reflects runtime configuration","Compare settings overview with backend environment and telemetry status.","Enabled, host/port/TLS/filter/auth/mapping and storage health are accurate without secrets.","Integration / Security","Critical"],
  ["Customer settings tabs route correctly","Open customer settings and switch information, branding and users tabs.","URL/tab state and content remain synchronized.","Navigation","Medium"],
  ["Authorized customer information edit persists","Edit permitted customer settings; save and reload.","Changes persist and appear in related views.","CRUD","High"],
  ["Unauthorized customer settings edit is denied","As operator/viewer, attempt UI and direct API changes.","Read-only behavior/access denial protects settings.","Authorization / Security","Critical"],
  ["Reseller branding updates supported fields","As reseller admin, edit branding/logo and save.","Branding applies within that reseller without affecting others.","CRUD / Data isolation","High"],
  ["Branding file validation protects the application","Upload unsupported/oversized/corrupt branding assets.","Invalid upload is rejected and previous branding remains intact.","Negative / File security","High"],
]);

batch("Reliability, UI and Security", [
  ["Loading states appear during slow requests","Throttle network and open major list/detail pages.","Clear loading state appears without duplicate submissions or layout collapse.","UI / Resilience","Medium"],
  ["API failure shows recoverable error","Force a representative list/detail request to fail.","Useful error/retry state appears and cached/previous data is not presented as newly saved.","Negative / Resilience","High"],
  ["Save action prevents duplicate submission","Double-click Save or use a slow network on create/edit forms.","Only one mutation/record is created and button shows pending state.","Concurrency / Regression","High"],
  ["Confirmation dialogs protect destructive actions","Trigger archive/delete actions and cancel, then confirm.","Cancel changes nothing; confirm affects only the named target.","UI / Safety","Critical"],
  ["Browser refresh preserves valid deep links","Refresh reseller, company, site, system, report and device detail routes.","Each route reloads successfully or redirects according to access.","Navigation / Regression","High"],
  ["Unknown route fails safely","Open a nonexistent path.","Application does not expose data or crash; safe fallback behavior occurs.","Negative / Navigation","Medium"],
  ["Desktop responsive layout is usable","Test supported desktop widths and zoom levels.","Navigation, tables, modals and charts remain readable and operable.","UI / Compatibility","Medium"],
  ["Mobile/narrow layout avoids inaccessible controls","Test narrow viewport for key monitoring/auth pages.","Critical controls/content remain reachable without destructive overlap.","UI / Compatibility","Medium"],
  ["Keyboard navigation reaches interactive controls","Use Tab/Shift+Tab/Enter/Escape through auth, header, sidebar, forms and dialogs.","Focus order is logical; actions and modal dismissal work by keyboard.","Accessibility","High"],
  ["Accessible labels and status announcements exist","Inspect form labels, icon buttons, tabs, loading/error/status regions.","Controls have accessible names and dynamic status is conveyed appropriately.","Accessibility","High"],
  ["Color contrast and non-color status cues are sufficient","Review light/dark modes and status/severity presentations.","Text is readable and meaning is not communicated by color alone.","Accessibility / UI","Medium"],
  ["Input is protected against script injection","Enter HTML/script-like content in names, notes and free-text fields.","Content is safely encoded/validated and no script executes.","Security","Critical"],
  ["Authentication tokens and secrets are not exposed","Inspect browser storage, URLs, logs and settings responses.","Passwords, MQTT password, Influx token and reset codes are not exposed.","Security","Critical"],
  ["Server enforces validation independent of UI","Send malformed/oversized payloads directly to representative APIs.","Server rejects invalid input with controlled errors and no partial writes.","API / Security","Critical"],
  ["Audit attribution remains after user deletion","Create an acknowledged alarm/note/activity, then delete the actor account.","Historical action retains human-readable attribution.","Data integrity / Regression","High"],
]);

const headers = ["Test Case ID","Test Scenario","Test Steps","Expected Result","Type","Priority","QA Status","Bug Status","Remarks","Retest Status","Closure Status"];
const rows = cases.map((c,i) => [
  `EPMP-${String(i+1).padStart(3,"0")}`,
  c.scenario,
  c.steps,
  c.expected,
  c.type,
  c.priority,
  "Not Tested",
  "Open",
  `Module: ${c.module}${c.remarks ? ` | ${c.remarks}` : ""}`,
  "Not Retested",
  "Open",
]);

test.getRange("A1:K1").values = [headers];
test.getRange("A2").write(rows);
test.showGridLines = false;
test.freezePanes.freezeRows(1);
test.freezePanes.freezeColumns(1);
test.tabColor = "#0B5D7A";
const used = `A1:K${rows.length+1}`;
test.getRange(used).format.font = {name:"Arial", size:10, color:"#1F2937"};
test.getRange("A1:K1").format = {fill:"#075276",font:{name:"Arial",size:10,bold:true,color:"#FFFFFF"},horizontalAlignment:"center",verticalAlignment:"center",wrapText:true,borders:{preset:"all",style:"thin",color:"#5AA6B8"}};
test.getRange("A1:K1").format.rowHeight = 30;
test.getRange(`A2:K${rows.length+1}`).format.verticalAlignment = "top";
test.getRange(`B2:D${rows.length+1}`).format.wrapText = true;
test.getRange(`I2:I${rows.length+1}`).format.wrapText = true;
test.getRange(`A2:A${rows.length+1}`).format.font = {name:"Arial",size:10,color:"#075276",bold:true};
test.getRange(`F2:F${rows.length+1}`).format.horizontalAlignment = "center";
test.getRange(`G2:H${rows.length+1}`).format.horizontalAlignment = "center";
test.getRange(`J2:K${rows.length+1}`).format.horizontalAlignment = "center";
for (let r=2;r<=rows.length+1;r++) if (r%2===0) test.getRange(`A${r}:K${r}`).format.fill="#EAF3F7";
const widths = {A:14,B:35,C:58,D:52,E:24,F:12,G:16,H:14,I:29,J:17,K:16};
for (const [col,w] of Object.entries(widths)) test.getRange(`${col}:${col}`).format.columnWidth = w;
test.getRange(`A2:K${rows.length+1}`).format.rowHeight = 45;
test.getRange(`G2:G${rows.length+1}`).dataValidation = {rule:{type:"list",values:["Not Tested","Pass","Fail","Blocked","N/A"]}};
test.getRange(`H2:H${rows.length+1}`).dataValidation = {rule:{type:"list",values:["Open","Closed","Deferred","Not Applicable"]}};
test.getRange(`J2:J${rows.length+1}`).dataValidation = {rule:{type:"list",values:["Not Retested","Pass","Fail","Blocked","N/A"]}};
test.getRange(`K2:K${rows.length+1}`).dataValidation = {rule:{type:"list",values:["Open","Closed","Deferred"]}};
test.getRange(`F2:F${rows.length+1}`).dataValidation = {rule:{type:"list",values:["Critical","High","Medium","Low"]}};
const statusRange = test.getRange(`G2:G${rows.length+1}`);
statusRange.conditionalFormats.add("containsText",{text:"Pass",format:{fill:"#0F8A5F",font:{color:"#FFFFFF",bold:true}}});
statusRange.conditionalFormats.add("containsText",{text:"Fail",format:{fill:"#D62F2F",font:{color:"#FFFFFF",bold:true}}});
statusRange.conditionalFormats.add("containsText",{text:"Blocked",format:{fill:"#F4B942",font:{color:"#422006",bold:true}}});
statusRange.conditionalFormats.add("containsText",{text:"Not Tested",format:{fill:"#F8D7C4",font:{color:"#9A3412"}}});
const retestRange = test.getRange(`J2:J${rows.length+1}`);
retestRange.conditionalFormats.add("containsText",{text:"Pass",format:{fill:"#0F8A5F",font:{color:"#FFFFFF",bold:true}}});
retestRange.conditionalFormats.add("containsText",{text:"Fail",format:{fill:"#D62F2F",font:{color:"#FFFFFF",bold:true}}});
retestRange.conditionalFormats.add("containsText",{text:"Not Retested",format:{fill:"#F8D7C4",font:{color:"#9A3412"}}});
const bugRange = test.getRange(`H2:H${rows.length+1}`);
bugRange.conditionalFormats.add("containsText",{text:"Closed",format:{fill:"#16855B",font:{color:"#FFFFFF"}}});
bugRange.conditionalFormats.add("containsText",{text:"Open",format:{fill:"#F7C7C3",font:{color:"#991B1B"}}});
const closeRange = test.getRange(`K2:K${rows.length+1}`);
closeRange.conditionalFormats.add("containsText",{text:"Closed",format:{fill:"#CDECCF",font:{color:"#166534",bold:true}}});
closeRange.conditionalFormats.add("containsText",{text:"Open",format:{fill:"#FFF1C2",font:{color:"#92400E"}}});
const table = test.tables.add(used,true,"ApplicationTestCases");
table.style = "TableStyleMedium2";
table.showFilterButton = true;

const modules = [...new Set(cases.map(c=>c.module))];
summary.showGridLines=false;
summary.tabColor="#16855B";
summary.getRange("A2").values=[["Emergency Power Management Platform - QA Coverage"]];
summary.getRange("A2:F2").format={font:{name:"Arial",size:16,bold:true,color:"#123047"},verticalAlignment:"center"};
summary.getRange("A4:B9").values=[
  ["Workbook purpose","Complete functional, integration, security, MQTT, regression, UI and accessibility test catalog"],
  ["Total test cases",rows.length],
  ["Default execution state","Not Tested"],
  ["Primary audience","QA engineers, developers, product owners and UAT testers"],
  ["Application basis","Current frontend routes, backend APIs, role model and MQTT telemetry implementation"],
  ["Usage","Execute rows in Test Cases; update QA, bug, retest and closure dropdowns; record evidence/defect IDs in Remarks"],
];
summary.getRange("A4:A9").format={fill:"#DCEAF1",font:{name:"Arial",size:10,bold:true,color:"#123047"}};
summary.getRange("B4:B9").format={font:{name:"Arial",size:10,color:"#1F2937"},wrapText:true};
summary.getRange("A11:D11").values=[["Module","Test Cases","Critical","High"]];
const moduleRows = modules.map(m=>[m,cases.filter(c=>c.module===m).length,cases.filter(c=>c.module===m&&c.priority==="Critical").length,cases.filter(c=>c.module===m&&c.priority==="High").length]);
summary.getRange("A12").write(moduleRows);
summary.getRange(`A11:D${11+moduleRows.length}`).format.font={name:"Arial",size:10,color:"#1F2937"};
summary.getRange("A11:D11").format={fill:"#075276",font:{name:"Arial",size:10,bold:true,color:"#FFFFFF"},horizontalAlignment:"center"};
summary.getRange(`B12:D${11+moduleRows.length}`).format.horizontalAlignment="center";
summary.getRange(`A11:D${11+moduleRows.length}`).format.borders={preset:"all",style:"thin",color:"#CBD5E1"};
summary.getRange("A:A").format.columnWidth=33;
summary.getRange("B:B").format.columnWidth=76;
summary.getRange("C:D").format.columnWidth=14;
summary.getRange("E:F").format.columnWidth=3;
summary.getRange("A2:F2").format.rowHeight=28;
summary.getRange("A4:B9").format.rowHeight=34;
summary.freezePanes.freezeRows(2);

wb.recalculate();
await fs.mkdir(outDir,{recursive:true});
const inspect = await wb.inspect({kind:"table",sheetId:"Test Cases",range:"A1:K8",include:"values,formulas",tableMaxRows:8,tableMaxCols:11,maxChars:8000});
console.log(inspect.ndjson);
const errors = await wb.inspect({kind:"match",searchTerm:"#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!|#SPILL!|#CALC!",options:{useRegex:true,maxResults:100},summary:"formula error scan"});
console.log(errors.ndjson);
for (const [sheetName,range,file] of [["Coverage Summary",`A1:D${12+moduleRows.length}`,"summary-preview.png"],["Test Cases","A1:K12","test-cases-preview.png"]]) {
  const img=await wb.render({sheetName,range,scale:1,format:"png"});
  await fs.writeFile(`${outDir}/${file}`,new Uint8Array(await img.arrayBuffer()));
}
const xlsx=await SpreadsheetFile.exportXlsx(wb);
await xlsx.save(outFile);
console.log(JSON.stringify({outFile,total:rows.length,modules:modules.length}));
