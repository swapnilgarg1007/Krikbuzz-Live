/** Fictional squads (no real players), in batting order. Pure data: the web client imports it too. */
export const SQUADS: Record<string, string[]> = {
  'Mumbai Mavericks': [
    'Arjun Mehta',
    'Rohan Desai',
    'Kabir Shah',
    'Vikram Rao',
    'Ishaan Kulkarni',
    'Neel Patil',
    'Aditya Joshi',
    'Sameer Khan',
    'Yash Pawar',
    'Dev Nair',
    'Tanmay Gokhale',
  ],
  'Chennai Chargers': [
    'Karthik Iyer',
    'Pranav Raghavan',
    'Siddharth Menon',
    'Aravind Kumar',
    'Harish Babu',
    'Naveen Subramanian',
    'Gokul Rajan',
    'Vignesh Murali',
    'Ashwath Ramesh',
    'Surya Prakash',
    'Balaji Venkat',
  ],
};

/** Batting order of a team: the next batter in is the first one who hasn't batted yet. */
export const battingOrder = (team: string) => SQUADS[team] ?? Array.from({ length: 11 }, (_, i) => `${team} ${i + 1}`);
