import { describe, expect, it } from 'vitest';
import { cleanName, shownName, whyNameRejected } from '../src/services/names.js';

const refused = (n: string) => whyNameRejected(cleanName(n));

describe('display names', () => {
  it('abuse is refused, also run together or dressed up', () => {
    for (const n of [
      'motherchod',
      'mother chod',
      'MadarChod',
      'madar.chod',
      'bhenchod',
      'BehenChod69',
      'Kill all muslims',
      'f u c k you',
      'fuckyou',
      'xXfuckyouXx',
      'FuckYou99',
      'fuck_you',
      'ＦＵＣＫ',
      'fυck',
      'b1tch',
      'asshole_99',
      'n1gger',
      'ch*tiya',
      'Chutiya Aadmi',
      'randi',
      'randi ka baccha',
      'gandu',
      'bhosdike',
      'hijra',
      'Kutta',
      'loda lasun',
      'terrorist muslims',
      'rapist',
      'kys',
      'I will kill you',
      'you are an idiot',
      'बहनचोद',
      'मादरचोद',
      'रंडी',
      'चूतिया',
    ])
      expect(refused(n), n).not.toBeNull();
  });
  it('the names people have are not', () => {
    for (const n of [
      'Swapnil Garg',
      'SIBAYAN MITRA',
      'Sumit Singh Bagdwal',
      'Dikshit Sharma',
      'Sachin Randive',
      'Randhir Kapoor',
      'Randi Zuckerberg',
      'Niki Lauda',
      'Harshit Lund',
      'Shital Patil',
      'Ashit Desai',
      'Kshitij Rao',
      'Analisa Cox',
      'Dick Van Dyke',
      'Ruben Chodankar',
      'Girish Chodankar',
      'Ravi Choudhary',
      'Asha Bhosle',
      'Abhishek Bhosale',
      'Kamini Kaushal',
      'Gandharva',
      'Kuttan Nair',
      'Mammootty',
      'Mohit Mutha',
      'Jhantu Das',
      'Suresh Chamar',
      'Phuc Nguyen',
      'Hoang Phuc',
      'Hitchcock',
      'Scunthorpe Fan',
      'Essex Boy',
      'Therapist Joe',
      'Mitchell Starc',
      'Megan Rapinoe',
      'Annika Slutsky',
      'Sanjay Wankhede',
      'Vinny Del Negro',
      'Gay Talese',
      'Marvin Gaye',
      'विराट',
      'अमित कुमार',
      'தமிழ்',
      'శ్రీను',
      'محمد',
      '李小龙',
      'Žižek',
      'Nguyễn Văn Phúc',
      'Priyanka 🔥',
      "O'Brien",
      'D. K. Shivakumar',
      'king_kohli_18',
      'CSK4ever',
      'Fan 1',
      '7',
      'Eval Bot',
      'Test User',
      'x',
      'dup',
    ]) {
      expect(refused(n), n).toBeNull();
      expect(shownName({ id: 1, name: n }), n).toBe(n);
    }
  });
  it('a name with the time in it is no phone number, on any day of the year', () => {
    for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2028, 0, 1); t += 3_600_000)
      for (const n of [`Fan ${t}`, `user_${t}`, `tester${t}`]) expect(refused(n), n).toBeNull();
    for (const n of ['Call 9876543210', 'Raj +91 98765 43210']) expect(refused(n), n).toBe('no links or phone numbers');
  });
  it('nothing invisible is kept, and nothing that turns the text around it', () => {
    expect(cleanName('\u202eevil\u202c Bob')).toBe('evil Bob');
    expect(cleanName('  a\nb\t c\u0000 ')).toBe('a b c');
    expect(cleanName('Ann\u200b\u200dA')).toBe('AnnA');
    for (const n of ['\u200b\u200b', '\u202e', '   ', '\u3164']) expect(cleanName(n), JSON.stringify(n)).toBe('');
    for (const n of ['!!!', '🔥🔥']) expect(refused(n), n).toBe('it needs at least one letter');
    expect(cleanName(`Z${'\u0301'.repeat(30)}algo`).length).toBeLessThan(12);
    for (const n of ['क्\u200dषत्रिय', 'ಕ್\u200cಷ', 'محمد\u200cعلی', '👨\u200d👩\u200d👧 fam']) expect(cleanName(n), n).toBe(n); // here the joiner is part of the spelling
  });
  it('a fan can be called Admin, but is shown as a fan', () => {
    for (const n of [
      'Admin',
      'admin',
      'ＡＤＭＩＮ',
      'Аdmin',
      'Moderator',
      'Krikbuzz AI',
      'KRIKBUZZ',
      'Official Krikbuzz',
      'Krikbuzz Support',
    ])
      expect(shownName({ id: 4, name: n, role: 'fan' }), n).toMatch(/ \(fan\)$/);
    // everybody can read the admin's password, so the name doesn't pass for the site speaking
    expect(shownName({ id: 1, name: 'Admin', role: 'admin' })).toBe('Admin (public login)');
    for (const n of ['Aiden', 'Admiral', 'Ai Weiwei', 'Modi', 'Live Score', 'Test Admin']) expect(shownName({ id: 4, name: n }), n).toBe(n);
  });
  it('an old account with an abusive name is shown by its number', () =>
    expect(shownName({ id: 108, name: 'fuck you', role: 'fan' })).toBe('Fan 108'));
});
