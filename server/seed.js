import { get, run, tx, setting } from './db.js';
import { hashPassword, normPhone, passwordProblem } from './auth.js';
import { setRouteStops } from './transit.js';

// Coordinates are approximate and the timetables are sample data: edit both from the admin console.
const STOPS = `Gazipur|Chowrasta|23.9890|90.3822
Tongi|Tongi Station Road|23.8915|90.4023
Abdullahpur||23.8797|90.4010
House Building|Uttara|23.8738|90.4006
BNS Center|BNS Uttara|23.8697|90.4004
Azampur|Ajompur Azompur Uttara|23.8677|90.4003
Rajlakshmi|Uttara|23.8640|90.4001
Jasimuddin|Uttara|23.8609|90.4003
Airport|Biman Bandar|23.8513|90.4081
Khilkhet||23.8289|90.4200
Kuril Bishwa Road|Bishwaroad|23.8210|90.4213
MES||23.8165|90.4053
Banani|Banani 11 Kakoli|23.7940|90.4012
Mohakhali||23.7780|90.3975
Jahangir Gate||23.7753|90.3897
Bijoy Sarani||23.7648|90.3853
Farmgate|Framgate|23.7580|90.3900
Karwan Bazar|Kawran Bazar|23.7510|90.3933
Bangla Motor||23.7461|90.3945
Shahbagh||23.7383|90.3958
Paltan||23.7305|90.4110
Gulistan||23.7251|90.4118
Motijheel||23.7330|90.4172
Saidabad|Sayedabad|23.7155|90.4262
Jatrabari||23.7104|90.4344
Mirpur 12||23.8280|90.3640
Mirpur 10||23.8070|90.3687
Mirpur 1||23.7956|90.3537
Kazipara||23.7990|90.3720
Shewrapara||23.7905|90.3755
Agargaon||23.7786|90.3795
Kalshi|Kalsi|23.8215|90.3765
ECB Chattar||23.8225|90.3930
Gabtoli||23.7837|90.3443
Technical||23.7810|90.3520
Shyamoli||23.7747|90.3655
Asad Gate||23.7600|90.3727
Dhanmondi 27||23.7555|90.3745
Science Lab||23.7390|90.3833
Notun Bazar||23.7975|90.4237
Badda||23.7805|90.4257
Rampura||23.7612|90.4196
Malibagh||23.7500|90.4130
Kakrail||23.7375|90.4090`.split('\n').map((l) => l.split('|'));
const ROUTES = [
  ['121', 330, 1380, 15, 'Gazipur,Tongi,Abdullahpur,House Building,BNS Center,Azampur,Airport,Khilkhet,Banani,Mohakhali,Farmgate,Karwan Bazar,Shahbagh,Paltan,Gulistan,Saidabad'],
  ['171', 335, 1385, 20, 'Abdullahpur,House Building,Azampur,Rajlakshmi,Jasimuddin,Airport,Khilkhet,MES,Banani,Mohakhali,Jahangir Gate,Bijoy Sarani,Farmgate,Bangla Motor,Shahbagh,Motijheel'],
  ['36', 330, 1380, 15, 'Mirpur 12,Mirpur 10,Kazipara,Shewrapara,Agargaon,Bijoy Sarani,Farmgate,Karwan Bazar,Shahbagh,Paltan,Motijheel'],
  ['27', 340, 1370, 20, 'Abdullahpur,Azampur,Airport,Khilkhet,Kuril Bishwa Road,Notun Bazar,Badda,Rampura,Malibagh,Kakrail,Gulistan'],
  ['8', 345, 1365, 20, 'Gabtoli,Technical,Shyamoli,Asad Gate,Dhanmondi 27,Science Lab,Shahbagh,Paltan,Gulistan,Jatrabari'],
  ['140', 350, 1370, 20, 'Mirpur 1,Mirpur 10,Kalshi,ECB Chattar,Kuril Bishwa Road,Airport,Azampur,House Building,Abdullahpur'],
];
const addUser = (role, name, phone, pass, extra = {}) => run('INSERT INTO users(role,type,name,phone,student_id,university,avatar,pass_hash,created) VALUES(?,?,?,?,?,?,?,?,?)',
  role, extra.type || 'general', name, phone, extra.sid ?? null, extra.uni ?? null, extra.avatar ?? null, hashPassword(pass), Date.now()).lastInsertRowid;

export function seed() {
  tx(() => {
    for (const [k, v] of Object.entries({ fare_per_km: 1.6, min_fare: 10, student_discount: 50, default_capacity: 40 })) run('INSERT OR IGNORE INTO settings VALUES(?,?)', k, String(v));
    if (!get('SELECT 1 FROM stops')) {
      for (const [n, a, lat, lng] of STOPS) run('INSERT INTO stops(name,alias,lat,lng) VALUES(?,?,?,?)', n, a, Number(lat), Number(lng));
      for (const [no, f, l, h, s] of ROUTES) {
        const id = run('INSERT INTO routes(bus_no,first_min,last_min,headway) VALUES(?,?,?,?)', no, f, l, h).lastInsertRowid;
        setRouteStops(id, s.split(',').map((n) => get('SELECT id FROM stops WHERE name=?', n).id));
      }
    }
    if (get("SELECT 1 FROM users WHERE role='admin'")) return;
    if (process.env.NODE_ENV === 'production') {
      const phone = normPhone(process.env.ADMIN_PHONE), pass = process.env.ADMIN_PASSWORD;
      if (!phone || passwordProblem(pass)) throw new Error('First production start: set ADMIN_PHONE (01XXXXXXXXX) and ADMIN_PASSWORD (6+ characters, upper, lower, number).');
      addUser('admin', 'BD Bus Authority', phone, pass); return;
    }
    // Demo accounts, never created in production. All use the password Demo123
    addUser('admin', 'BD Bus Authority', '01700000001', 'Demo123');
    [['Rahim Uddin', '01700000002', '121', 'Dhaka Metro Ba 11-1210'], ['Karim Mia', '01700000003', '171', 'Dhaka Metro Ba 11-1711'], ['Jamal Hossain', '01700000004', '36', 'Dhaka Metro Ba 11-3620']].forEach(([n, p, no, plate]) => {
      const d = addUser('driver', n, p, 'Demo123');
      run('INSERT INTO buses(plate,route_id,driver_id,capacity) VALUES(?,?,?,?)', plate, get('SELECT id FROM routes WHERE bus_no=?', no).id, d, setting('default_capacity'));
    });
    addUser('passenger', 'Demo Student', '01700000005', 'Demo123', { type: 'student', sid: '223031050', uni: 'Shanto-Mariam University of Creative Technology', avatar: '/img/demo-avatar.png' });
    addUser('passenger', 'Demo Passenger', '01700000006', 'Demo123');
  });
}
