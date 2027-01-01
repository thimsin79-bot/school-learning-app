-- The school calls the kindergarten years "level", not "class". Only the Khmer names change.
update public.levels set name_km = v.name_km
from (values ('K1', 'មត្តេយ្យកម្រិតទី១'), ('K2', 'មត្តេយ្យកម្រិតទី២'), ('K3', 'មត្តេយ្យកម្រិតទី៣')) v (code, name_km)
where levels.code = v.code;
