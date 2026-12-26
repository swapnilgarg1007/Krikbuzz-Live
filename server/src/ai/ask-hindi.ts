/**
 * Questions typed in Hindi script. Each word is swapped for the spelling the parser already
 * knows ("कितने" -> "kitne", "विकेट" -> "wicket", "कबीर" -> "Kabir"), so one set of rules reads
 * English, Hinglish and Hindi. A word that isn't listed stays as it is, and the parser then
 * treats it as not understood: it is never guessed or skipped.
 */
const TABLE = `
  कबीर=Kabir शाह=Shah अर्जुन=Arjun मेहता=Mehta रोहन=Rohan देसाई=Desai विक्रम=Vikram राव=Rao ईशान=Ishaan इशान=Ishaan कुलकर्णी=Kulkarni नील=Neel पाटिल=Patil पाटील=Patil
  आदित्य=Aditya जोशी=Joshi समीर=Sameer खान=Khan ख़ान=Khan यश=Yash पवार=Pawar देव=Dev नायर=Nair तन्मय=Tanmay गोखले=Gokhale
  कार्तिक=Karthik अय्यर=Iyer प्रणव=Pranav राघवन=Raghavan सिद्धार्थ=Siddharth मेनन=Menon अरविंद=Aravind अरविन्द=Aravind कुमार=Kumar हरीश=Harish बाबू=Babu
  नवीन=Naveen सुब्रमण्यम=Subramanian सुब्रमण्यन=Subramanian सुब्रमनियन=Subramanian गोकुल=Gokul राजन=Rajan विग्नेश=Vignesh विघ्नेश=Vignesh मुरली=Murali अश्वथ=Ashwath अश्वत्थ=Ashwath रमेश=Ramesh
  सूर्य=Surya सूर्या=Surya प्रकाश=Prakash बालाजी=Balaji वेंकट=Venkat वेंकेट=Venkat
  मुंबई=Mumbai मुम्बई=Mumbai चेन्नई=Chennai चेन्नै=Chennai मैवरिक्स=Mavericks मावरिक्स=Mavericks मेवरिक्स=Mavericks चार्जर्स=Chargers
  विराट=Virat कोहली=Kohli रोहित=Rohit शर्मा=Sharma धोनी=Dhoni बुमराह=Bumrah सचिन=Sachin तेंदुलकर=Tendulkar हार्दिक=Hardik पंड्या=Pandya पांड्या=Pandya जडेजा=Jadeja पंत=Pant यादव=Yadav शमी=Shami सिराज=Siraj अश्विन=Ashwin
  भारत=India पाकिस्तान=Pakistan ऑस्ट्रेलिया=Australia

  क्या=kya कौन=kaun कौनसा=kaunsa कौनसे=kaunse कौनसी=kaunsi किसने=kisne किसको=kisko किसे=kisko किसका=kiska किसके=kiske किसकी=kiski कितना=kitna कितने=kitne कितनी=kitni कैसे=kaise कैसा=kaisa कैसी=kaisi कब=kab
  है=hai हैं=hain था=tha थे=the थी=thi ने=ne को=ko का=ka के=ke की=ki में=mein से=se पर=on और=aur या=ya तो=to भी=bhi ही=hi सा=wala सी=wali से=se यह=this ये=this इस=this वाला=wala वाले=wale वाली=wali
  अब=now अभी=abhi आज=today तक=tak सबसे=sabse कर=kar हो=ho रहा=raha रहे=rahe रही=rahi गया=gaya गए=gaye गये=gaye गई=gayi चुका=gaya चुके=gaye चुकी=gayi किया=kiya किए=kiye आया=aaya आए=aaye आये=aaye आई=aayi
  बताओ=batao बताइए=batao बताइये=batao मुझे=me हमें=us नाम=name हुआ=hua हुए=hue हुई=hui हाल=haal स्थिति=situation सारांश=summary चल=going लिए=liye लिये=liye लिया=liya ली=liya
  पहला=pehla पहले=pehle पहली=pehli दूसरा=doosra दूसरे=doosre दूसरी=doosri तीसरा=third तीसरे=third तीसरी=third चौथा=fourth चौथे=fourth चौथी=fourth पांचवां=fifth पाँचवाँ=fifth पांचवें=fifth पाँचवें=fifth पांचवे=fifth
  छठा=sixth छठे=sixth छठवें=sixth सातवां=seventh सातवें=seventh आठवां=eighth आठवें=eighth नौवां=ninth नौवें=ninth नवें=ninth दसवां=tenth दसवें=tenth पिछला=pichla पिछले=pichle पिछली=pichli आखिरी=last आख़िरी=last अंतिम=last

  रन=run रनों=runs स्कोर=score बनाए=banaye बनाये=banaye बनाया=banaya बना=bana बने=bane बनी=bani विकेट=wicket विकेटें=wickets ओवर=over ओवरों=overs गेंद=ball गेंदें=balls गेंदों=balls बॉल=ball बॉलें=balls
  छक्का=six छक्के=sixes छक्कों=sixes चौका=four चौके=fours चौकों=fours मारा=hit मारे=hit मारी=hit लगा=hit लगे=hit लगाया=hit लगाए=hit लगाये=hit जड़े=hit डॉट=dot वाइड=wide नो=no एक्स्ट्रा=extra अतिरिक्त=extra
  टीम=team टीमें=teams टीमों=teams मैच=match पारी=innings खिलाड़ी=player बल्लेबाज=batter बल्लेबाज़=batter बल्लेबाजी=batting बल्लेबाज़ी=batting बैटिंग=batting गेंदबाज=bowler गेंदबाज़=bowler बॉलर=bowler गेंदबाजी=bowling गेंदबाज़ी=bowling बॉलिंग=bowling
  आउट=out नाबाद=notout कैच=catch गिरे=gire गिरा=gira गिरी=giri खेल=khel खेला=faced खेले=faced खेली=faced खेलीं=faced दिए=diye दिये=diye दिया=diya दी=diya लुटाए=lutaye साझेदारी=partnership अर्धशतक=fifty शतक=century
  टारगेट=target लक्ष्य=target रेट=rate स्ट्राइक=strike इकॉनमी=economy इकोनॉमी=economy इकॉनॉमी=economy चाहिए=chahiye चाहिये=chahiye जरूरी=required ज़रूरी=required जरूरत=need ज़रूरत=need बाकी=baki बचे=left बची=left बचा=left
  जीत=jeet जीतने=jeetne जीता=jeeta जीती=jeeti जीते=jeete जीतेगा=jeetega जीतेगी=jeetegi ज्यादा=zyada ज़्यादा=zyada अधिक=zyada कम=kam बड़ा=biggest बड़ी=biggest बड़े=biggest अच्छा=accha अच्छी=accha अच्छे=accha बेहतरीन=accha बढ़िया=accha
  महंगा=expensive महँगा=expensive महंगी=expensive महंगे=expensive सस्ता=sasta किफायती=economical तेज=tez तेज़=tez मौसम=weather बारिश=rain टॉस=toss कप्तान=captain अंपायर=umpire`;

const WORDS = new Map(
  TABLE.trim()
    .split(/\s+/)
    .map((pair) => pair.normalize('NFKC').split('=') as [string, string]),
);

/** A run of Hindi letters and signs. The digits and the full stop are handled on their own. */
const HINDI_WORD = /[\u0900-\u0963\u0970-\u097f]+/g;

export function fromHindi(text: string): string {
  if (!/[\u0900-\u097f]/.test(text)) return text;
  return text
    .normalize('NFKC')
    .replace(/[\u200c\u200d]/g, '') // invisible joiners some keyboards add
    .replace(HINDI_WORD, (w) => WORDS.get(w) ?? w)
    .replace(/[\u0966-\u096f]/g, (d) => String(d.charCodeAt(0) - 0x966))
    .replace(/।/g, '?');
}
