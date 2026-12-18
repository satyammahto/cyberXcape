/**
 * CYBERXCAPE question bank: Stage 1 = 20 cybersecurity MCQs (5 easy, 10 medium, 5 hard),
 * Stage 2 = 20 C debugging code MCQs (10 programs x 2 questions).
 * Used as the default bank on first boot. Admins can edit everything in the Admin Console.
 */
import type { McqQuestionDoc } from '../src/types/cyberxcape.ts';

type SeedQuestion = Omit<McqQuestionDoc, 'id' | 'position' | 'isActive'>;

const SEED: SeedQuestion[] = [
  {
    "stage": 1,
    "category": "Easy",
    "prompt": "Which of the following is the strongest password?",
    "code": null,
    "options": [
      "password123",
      "12345678",
      "R!ver_74#Cloud",
      "yourname2026"
    ],
    "correctIndex": 2,
    "points": 30,
    "negativePoints": 0,
    "explanation": "It is long and mixes upper and lower case, digits and symbols, and it isn't a dictionary word or a personal detail.",
    "lockOptions": false
  },
  {
    "stage": 1,
    "category": "Easy",
    "prompt": "A stranger calls claiming to be from your bank's fraud department and asks you to read out the 6-digit OTP that just arrived on your phone to \"cancel a fake transaction.\" What is happening?",
    "code": null,
    "options": [
      "A scammer is trying to use your OTP to authorize a transaction or hijack your account",
      "The bank is verifying your identity safely",
      "Your SIM card is being upgraded automatically",
      "The bank's server lost your phone number"
    ],
    "correctIndex": 0,
    "points": 30,
    "negativePoints": 0,
    "explanation": "Real banks never ask you to read out an OTP. Anyone who has it can approve the transaction.",
    "lockOptions": false
  },
  {
    "stage": 1,
    "category": "Easy",
    "prompt": "A pop-up on a website flashes red: \"YOUR COMPUTER HAS 15 VIRUSES! CALL THIS NUMBER NOW!\" What is it most likely?",
    "code": null,
    "options": [
      "An official government warning",
      "A normal operating system update",
      "A low-battery alert",
      "A fake tech-support scam trying to scare you"
    ],
    "correctIndex": 3,
    "points": 30,
    "negativePoints": 0,
    "explanation": "Scareware uses panic to get you to call the scammers or install their \"fix\".",
    "lockOptions": false
  },
  {
    "stage": 1,
    "category": "Easy",
    "prompt": "You find a USB pendrive labeled \"Exam_Answers_2026\" lying near the campus canteen. What is the smartest action?",
    "code": null,
    "options": [
      "Plug it into your personal laptop right away to check it",
      "Do not plug it into any device; hand it over to campus security or IT staff",
      "Plug it into a lab PC so your own laptop stays safe",
      "Connect it to your smartphone using an OTG cable"
    ],
    "correctIndex": 1,
    "points": 30,
    "negativePoints": 0,
    "explanation": "Dropped USB drives are a classic baiting attack. They can install malware the moment they are plugged in.",
    "lockOptions": false
  },
  {
    "stage": 1,
    "category": "Easy",
    "prompt": "Before clicking a link in an email, how can you safely check where it actually goes on a computer?",
    "code": null,
    "options": [
      "Click it twice quickly",
      "Hover your mouse cursor over the link to preview the real web address",
      "Print the email on paper",
      "Turn off your antivirus first"
    ],
    "correctIndex": 1,
    "points": 30,
    "negativePoints": 0,
    "explanation": "Hovering shows the real link target, which often differs from the text that is displayed.",
    "lockOptions": false
  },
  {
    "stage": 1,
    "category": "Medium",
    "prompt": "A student downloads a free \"PDF Merger\" tool that works normally, but secretly opens a backdoor for an attacker in the background. What type of malware is this?",
    "code": null,
    "options": [
      "Worm",
      "Cookie",
      "Captcha",
      "Trojan"
    ],
    "correctIndex": 3,
    "points": 50,
    "negativePoints": 0,
    "explanation": "A Trojan pretends to be useful software while hiding a malicious function such as a backdoor.",
    "lockOptions": false
  },
  {
    "stage": 1,
    "category": "Medium",
    "prompt": "In the CIA triad (Confidentiality, Integrity, Availability), which pillar is violated if someone secretly changes your exam marks in a database from 65 to 95?",
    "code": null,
    "options": [
      "Integrity",
      "Availability",
      "Confidentiality",
      "Portability"
    ],
    "correctIndex": 0,
    "points": 50,
    "negativePoints": 0,
    "explanation": "Integrity means data stays accurate and unaltered. An unauthorized change breaks it.",
    "lockOptions": false
  },
  {
    "stage": 1,
    "category": "Medium",
    "prompt": "A new lab assistant is given access only to print attendance sheets, not to delete student records or change server settings. Which security principle is being applied?",
    "code": null,
    "options": [
      "Security through obscurity",
      "Open access policy",
      "Principle of Least Privilege",
      "Defense in Depth"
    ],
    "correctIndex": 2,
    "points": 50,
    "negativePoints": 0,
    "explanation": "Give each person only the minimum access their job needs, so a mistake or a stolen account can do little damage.",
    "lockOptions": false
  },
  {
    "stage": 1,
    "category": "Medium",
    "prompt": "What is the key difference between a computer Virus and a Worm?",
    "code": null,
    "options": [
      "A Worm spreads across a network on its own, whereas a Virus attaches to a host file and needs user action to spread",
      "A Virus only affects smartphones, while a Worm only affects routers",
      "A Worm is always harmless",
      "A Virus cannot be detected by antivirus software"
    ],
    "correctIndex": 0,
    "points": 50,
    "negativePoints": 0,
    "explanation": "Worms self-propagate through network flaws. Viruses ride on files that a user opens or runs.",
    "lockOptions": false
  },
  {
    "stage": 1,
    "category": "Medium",
    "prompt": "An attacker on the same public Wi-Fi as a victim secretly intercepts and relays messages between the victim and a website. What is this attack called?",
    "code": null,
    "options": [
      "Brute-force attack",
      "SQL Injection",
      "Man-in-the-Middle (MitM) attack",
      "Cold boot attack"
    ],
    "correctIndex": 2,
    "points": 50,
    "negativePoints": 0,
    "explanation": "The attacker sits between the two parties and can read or change the traffic.",
    "lockOptions": false
  },
  {
    "stage": 1,
    "category": "Medium",
    "prompt": "Why is hashing used instead of encryption when storing user passwords in a website's database?",
    "code": null,
    "options": [
      "Hashing makes passwords easier for admins to read",
      "Hashing is one-way, so even if the database is stolen, the original passwords cannot simply be decrypted back",
      "Encryption does not work on letters",
      "Hashing automatically emails users when they forget their password"
    ],
    "correctIndex": 1,
    "points": 50,
    "negativePoints": 0,
    "explanation": "Encryption can be reversed with a key. A hash cannot, so a leak doesn't directly reveal the passwords.",
    "lockOptions": false
  },
  {
    "stage": 1,
    "category": "Medium",
    "prompt": "An administrator connects to a remote Linux lab server over campus Wi-Fi using Telnet instead of SSH. What is the immediate risk if another student is sniffing packets on the same subnet?",
    "code": null,
    "options": [
      "The server's hard drive will automatically format",
      "Telnet uses too much bandwidth and crashes the router",
      "The student can only see the IP address, not the password",
      "Both login credentials and every typed command can be read in plaintext"
    ],
    "correctIndex": 3,
    "points": 50,
    "negativePoints": 0,
    "explanation": "Telnet has no encryption. SSH encrypts the whole session.",
    "lockOptions": false
  },
  {
    "stage": 1,
    "category": "Medium",
    "prompt": "A user types the correct web address of their bank, yet their browser silently loads a fake lookalike site hosted at a different IP address. Which attack is most likely responsible?",
    "code": null,
    "options": [
      "DNS spoofing / cache poisoning",
      "Brute-force password guessing",
      "Buffer overflow",
      "Disk fragmentation"
    ],
    "correctIndex": 0,
    "points": 50,
    "negativePoints": 0,
    "explanation": "Poisoned DNS records point a real domain name to the attacker's IP address.",
    "lockOptions": false
  },
  {
    "stage": 1,
    "category": "Medium",
    "prompt": "During a network audit, you notice one external IP address sending TCP SYN packets to ports 21, 22, 23, 80, 443 and 3306 in under two seconds. What is the attacker doing?",
    "code": null,
    "options": [
      "Performing a routine software update",
      "Running a local backup job",
      "Conducting a port scan to discover open services",
      "Executing a normal email sync"
    ],
    "correctIndex": 2,
    "points": 50,
    "negativePoints": 0,
    "explanation": "Fast probes across many common service ports are a sign of reconnaissance.",
    "lockOptions": false
  },
  {
    "stage": 1,
    "category": "Medium",
    "prompt": "Ransomware encrypts a hospital's scheduling servers, making patient records inaccessible even though no data was leaked publicly. Which pillar of the CIA triad was primarily impacted?",
    "code": null,
    "options": [
      "Confidentiality",
      "Non-repudiation",
      "Authentication",
      "Availability"
    ],
    "correctIndex": 3,
    "points": 50,
    "negativePoints": 0,
    "explanation": "Nothing was leaked or changed, but legitimate users can no longer get to the data.",
    "lockOptions": false
  },
  {
    "stage": 1,
    "category": "Hard",
    "prompt": "A single comma is changed inside a 500 MB software installer before it is hashed with SHA-256. How does the new hash compare to the original?",
    "code": null,
    "options": [
      "Only the last character of the hash changes",
      "The entire hash changes drastically due to the avalanche effect",
      "The hash becomes longer to reflect the edit",
      "The hash stays identical because punctuation is ignored"
    ],
    "correctIndex": 1,
    "points": 80,
    "negativePoints": 0,
    "explanation": "Any change to the input, even one bit, gives a completely different fixed-length digest.",
    "lockOptions": false
  },
  {
    "stage": 1,
    "category": "Hard",
    "prompt": "A student copies a string ending in \"==\" from an API header and decodes it back into readable JSON without needing any secret key. What was applied to that string?",
    "code": null,
    "options": [
      "Salted SHA-256 hashing",
      "RSA-2048 encryption",
      "Base64 encoding",
      "Diffie-Hellman key exchange"
    ],
    "correctIndex": 2,
    "points": 80,
    "negativePoints": 0,
    "explanation": "Base64 is an encoding, not encryption. The \"==\" padding and decoding without a key give it away.",
    "lockOptions": false
  },
  {
    "stage": 1,
    "category": "Hard",
    "prompt": "While logged into their bank in one tab, a user visits a malicious site in another tab that silently triggers a fund-transfer request using the user's active session cookie. Which attack is this?",
    "code": null,
    "options": [
      "Cross-Site Request Forgery (CSRF)",
      "Man-in-the-Middle (MitM)",
      "SQL Injection",
      "Cross-Site Scripting (XSS)"
    ],
    "correctIndex": 0,
    "points": 80,
    "negativePoints": 0,
    "explanation": "The forged request rides on the victim's logged-in session. CSRF tokens and SameSite cookies stop it.",
    "lockOptions": false
  },
  {
    "stage": 1,
    "category": "Hard",
    "prompt": "A profile-picture feature lets users paste any image URL for the server to fetch and preview. An attacker supplies an internal localhost address and reads private server metadata. What vulnerability class is this?",
    "code": null,
    "options": [
      "Clickjacking",
      "Brute-force login",
      "Buffer underflow",
      "Server-Side Request Forgery (SSRF)"
    ],
    "correctIndex": 3,
    "points": 80,
    "negativePoints": 0,
    "explanation": "The attacker makes the server send requests to internal addresses that it can reach but outsiders can't.",
    "lockOptions": false
  },
  {
    "stage": 1,
    "category": "Hard",
    "prompt": "What is the security purpose of setting the \"HttpOnly\" flag on a session cookie?",
    "code": null,
    "options": [
      "It forces the website to run over unencrypted HTTP",
      "It prevents client-side JavaScript from reading the cookie, reducing session theft via XSS",
      "It deletes the cookie after 10 seconds",
      "It compresses the cookie to save bandwidth"
    ],
    "correctIndex": 1,
    "points": 80,
    "negativePoints": 0,
    "explanation": "Even if an XSS script runs, it can't read document.cookie to steal the session.",
    "lockOptions": false
  },
  {
    "stage": 2,
    "category": "Hard · Caesar Cipher Encryptor",
    "prompt": "This program does not compile. What is the compile error?",
    "code": "// Program 1: Caesar Cipher Encryptor\n// Goal: Encrypts uppercase letters by shifting them forward by key, wrapping Z back to A.\n// Expected output: CHUR GDB\n\n#include <stdio.h>\n#include <string.h>\n\n/* Caesar cipher: shift every uppercase letter forward by key, wrapping Z -> A */\nvoid encrypt(char *msg, int key) {\n    for (int i = 0; i < strlen(msg); i++) {\n        if (msg[i] >= 'A' && msg[i] <= 'Z')\n            msg[i] = 'A' + (msg[i] - 'A' + key) % 25\n    }\n}\n\nint main(void) {\n    char msg[] = \"ZERO DAY\";\n    encrypt(msg, 3);\n    printf(\"%s\\n\", msg);\n    return 0;\n}",
    "options": [
      "strlen() cannot be used in a for-loop condition",
      "A semicolon is missing at the end of the msg[i] = ... statement inside the if",
      "A char array cannot be modified inside a function",
      "'A' plus an int cannot be stored in a char"
    ],
    "correctIndex": 1,
    "points": 80,
    "negativePoints": 0,
    "explanation": "The msg[i] = ... line ends without ';' so gcc reports \"expected ';' before '}'\".",
    "lockOptions": false
  },
  {
    "stage": 2,
    "category": "Hard · Caesar Cipher Encryptor",
    "prompt": "After fixing the compile error, the program prints DHUR GDC instead of CHUR GDB. Which change fixes it?",
    "code": "// Program 1: Caesar Cipher Encryptor\n// Goal: Encrypts uppercase letters by shifting them forward by key, wrapping Z back to A.\n// Expected output: CHUR GDB\n\n#include <stdio.h>\n#include <string.h>\n\n/* Caesar cipher: shift every uppercase letter forward by key, wrapping Z -> A */\nvoid encrypt(char *msg, int key) {\n    for (int i = 0; i < strlen(msg); i++) {\n        if (msg[i] >= 'A' && msg[i] <= 'Z')\n            msg[i] = 'A' + (msg[i] - 'A' + key) % 25\n    }\n}\n\nint main(void) {\n    char msg[] = \"ZERO DAY\";\n    encrypt(msg, 3);\n    printf(\"%s\\n\", msg);\n    return 0;\n}",
    "options": [
      "Change the key from 3 to 4",
      "Change <= 'Z' to < 'Z'",
      "Change 'A' + to 'Z' -",
      "Change % 25 to % 26"
    ],
    "correctIndex": 3,
    "points": 80,
    "negativePoints": 0,
    "explanation": "The alphabet has 26 letters. With % 25, Z (25) + 3 = 28 % 25 = 3 gives D instead of C, and Y wraps to C instead of B.",
    "lockOptions": false
  },
  {
    "stage": 2,
    "category": "Medium · Packet XOR Checksum",
    "prompt": "What is wrong with the loop for (int i = 0; i <= len; i++)?",
    "code": "// Program 2: Packet XOR Checksum\n// Goal: Computes the XOR of all 5 packet bytes.\n// Expected output: Checksum: 0x12\n\n#include <stdio.h>\n\n/* Packet checksum: XOR of all bytes in the packet */\nint main(void) {\n    unsigned char packet[] = {0x45, 0x10, 0x3C, 0x7A, 0x01};\n    int len = 5;\n    unsigned char checksum = 0;\n\n    for (int i = 0; i <= len; i++)\n        checksum = checksum | packet[i];\n\n    printf(\"Checksum: 0x%02X\\n\", checksum);\n    return 0;\n}",
    "options": [
      "It reads packet[5], one byte past the end of the array (out-of-bounds read)",
      "It skips the first byte, packet[0]",
      "It runs forever because len never changes",
      "Nothing; <= is needed to include the last byte"
    ],
    "correctIndex": 0,
    "points": 50,
    "negativePoints": 0,
    "explanation": "Valid indexes are 0 to 4. i <= len also touches index 5, which is undefined behaviour.",
    "lockOptions": false
  },
  {
    "stage": 2,
    "category": "Medium · Packet XOR Checksum",
    "prompt": "With the loop fixed, which operator must replace | so the program prints Checksum: 0x12?",
    "code": "// Program 2: Packet XOR Checksum\n// Goal: Computes the XOR of all 5 packet bytes.\n// Expected output: Checksum: 0x12\n\n#include <stdio.h>\n\n/* Packet checksum: XOR of all bytes in the packet */\nint main(void) {\n    unsigned char packet[] = {0x45, 0x10, 0x3C, 0x7A, 0x01};\n    int len = 5;\n    unsigned char checksum = 0;\n\n    for (int i = 0; i <= len; i++)\n        checksum = checksum | packet[i];\n\n    printf(\"Checksum: 0x%02X\\n\", checksum);\n    return 0;\n}",
    "options": [
      "&",
      "||",
      "^",
      "+"
    ],
    "correctIndex": 2,
    "points": 50,
    "negativePoints": 0,
    "explanation": "An XOR checksum uses ^. 0x45 ^ 0x10 ^ 0x3C ^ 0x7A ^ 0x01 = 0x12. Bitwise OR only sets bits and never cancels them.",
    "lockOptions": false
  },
  {
    "stage": 2,
    "category": "Medium · Password Policy Checker",
    "prompt": "A modern C compiler rejects this program with \"implicit declaration of function 'isupper'\". What fixes it?",
    "code": "// Program 3: Password Policy Checker\n// Goal: A password is Strong only if it has an uppercase letter, a lowercase letter, a digit AND a special character.\n// Expected output for \"Tech@rena\": Weak\n\n#include <stdio.h>\n\n/* Password policy: needs an uppercase letter, a lowercase letter,\n   a digit AND a special character */\nint main(void) {\n    char pwd[] = \"Tech@rena\";\n    int upper = 0, lower = 0, digit = 0, special = 0;\n\n    for (int i = 0; pwd[i] != '\\0'; i++) {\n        if (isupper(pwd[i])) upper = 1;\n        else if (islower(pwd[i])) lower = 1;\n        else if (isdigit(pwd[i])) digit = 1;\n        else special = 1;\n    }\n\n    if (upper || lower || digit || special)\n        printf(\"Strong\\n\");\n    else\n        printf(\"Weak\\n\");\n    return 0;\n}",
    "options": [
      "Add #include <string.h>",
      "Add #include <stdlib.h>",
      "Add #include <ctype.h>",
      "Declare int isupper; above main"
    ],
    "correctIndex": 2,
    "points": 50,
    "negativePoints": 0,
    "explanation": "isupper, islower and isdigit are declared in <ctype.h>. Since C99, calling an undeclared function is an error (GCC 14 and Clang 16+ stop on it).",
    "lockOptions": false
  },
  {
    "stage": 2,
    "category": "Medium · Password Policy Checker",
    "prompt": "Once it compiles, the program prints Strong for \"Tech@rena\", which has no digit. Why?",
    "code": "// Program 3: Password Policy Checker\n// Goal: A password is Strong only if it has an uppercase letter, a lowercase letter, a digit AND a special character.\n// Expected output for \"Tech@rena\": Weak\n\n#include <stdio.h>\n\n/* Password policy: needs an uppercase letter, a lowercase letter,\n   a digit AND a special character */\nint main(void) {\n    char pwd[] = \"Tech@rena\";\n    int upper = 0, lower = 0, digit = 0, special = 0;\n\n    for (int i = 0; pwd[i] != '\\0'; i++) {\n        if (isupper(pwd[i])) upper = 1;\n        else if (islower(pwd[i])) lower = 1;\n        else if (isdigit(pwd[i])) digit = 1;\n        else special = 1;\n    }\n\n    if (upper || lower || digit || special)\n        printf(\"Strong\\n\");\n    else\n        printf(\"Weak\\n\");\n    return 0;\n}",
    "options": [
      "The final if uses ||, so meeting any one rule is enough; it must use &&",
      "@ is counted as a digit by isdigit()",
      "The loop stops before the last character",
      "special is never set to 1"
    ],
    "correctIndex": 0,
    "points": 50,
    "negativePoints": 0,
    "explanation": "The policy needs all four rules. Use upper && lower && digit && special.",
    "lockOptions": false
  },
  {
    "stage": 2,
    "category": "Medium · Username Greeting",
    "prompt": "What happens when this program runs?",
    "code": "// Program 4: Username Greeting\n// Goal: Prints a greeting. The username comes from outside and may be longer than the buffer.\n// Expected output after the fix: Welcome, adminis\n\n#include <stdio.h>\n#include <string.h>\n\n/* Greets a user. The username comes from outside and may be long. */\nint main(void) {\n    const char *input = \"administrator_root\";\n    char name[8];\n\n    strcpy(name, input);\n    printf(\"Welcome, %s\\n\", name);\n    return 0;\n}",
    "options": [
      "It safely prints Welcome, administrator_root",
      "strcpy writes 19 bytes into an 8-byte buffer: a stack buffer overflow (it can crash with \"stack smashing detected\")",
      "The compiler automatically grows name to 19 bytes",
      "strcpy copies only the first 8 characters"
    ],
    "correctIndex": 1,
    "points": 50,
    "negativePoints": 0,
    "explanation": "strcpy has no length limit. Overflowing a stack buffer is a classic route to memory corruption and code execution.",
    "lockOptions": false
  },
  {
    "stage": 2,
    "category": "Medium · Username Greeting",
    "prompt": "Which replacement for the strcpy line is safe?",
    "code": "// Program 4: Username Greeting\n// Goal: Prints a greeting. The username comes from outside and may be longer than the buffer.\n// Expected output after the fix: Welcome, adminis\n\n#include <stdio.h>\n#include <string.h>\n\n/* Greets a user. The username comes from outside and may be long. */\nint main(void) {\n    const char *input = \"administrator_root\";\n    char name[8];\n\n    strcpy(name, input);\n    printf(\"Welcome, %s\\n\", name);\n    return 0;\n}",
    "options": [
      "strcpy(name, input, 8);",
      "name = input;",
      "strncpy(name, input, sizeof name + 1);",
      "snprintf(name, sizeof name, \"%s\", input);"
    ],
    "correctIndex": 3,
    "points": 50,
    "negativePoints": 0,
    "explanation": "snprintf never writes more than sizeof name bytes and always adds '\\0'. strcpy takes no length argument, you can't assign to an array, and sizeof name + 1 still overflows by one.",
    "lockOptions": false
  },
  {
    "stage": 2,
    "category": "Hard · Hashed Password Login",
    "prompt": "Why does this program fail to compile?",
    "code": "// Program 5: Hashed Password Login\n// Goal: Login succeeds only when the typed password's djb2 hash equals the stored hash.\n// Expected output: Login Failed (the passwords differ in case)\n\n#include <stdio.h>\n\n/* djb2 hash: login succeeds only if the typed password hashes\n   to the stored hash */\nunsigned long djb2(const char str) {\n    unsigned long hash = 5381;\n    int c;\n    while ((c = *str++))\n        hash = hash * 33 + c;\n    return hash;\n}\n\nint main(void) {\n    unsigned long stored = djb2(\"S3cure!\");\n    unsigned long typed  = djb2(\"s3cure!\");\n\n    if (stored = typed)\n        printf(\"Login OK\\n\");\n    else\n        printf(\"Login Failed\\n\");\n    return 0;\n}",
    "options": [
      "unsigned long cannot store a hash value",
      "The while loop needs curly braces",
      "5381 is not a valid integer literal",
      "The parameter is const char str (a single char) but is used as a pointer; it must be const char *str"
    ],
    "correctIndex": 3,
    "points": 80,
    "negativePoints": 0,
    "explanation": "*str++ needs a pointer. With a plain char, gcc reports \"invalid type argument of unary '*'\" and \"increment of read-only parameter\".",
    "lockOptions": false
  },
  {
    "stage": 2,
    "category": "Hard · Hashed Password Login",
    "prompt": "With the parameter fixed, what does if (stored = typed) do?",
    "code": "// Program 5: Hashed Password Login\n// Goal: Login succeeds only when the typed password's djb2 hash equals the stored hash.\n// Expected output: Login Failed (the passwords differ in case)\n\n#include <stdio.h>\n\n/* djb2 hash: login succeeds only if the typed password hashes\n   to the stored hash */\nunsigned long djb2(const char str) {\n    unsigned long hash = 5381;\n    int c;\n    while ((c = *str++))\n        hash = hash * 33 + c;\n    return hash;\n}\n\nint main(void) {\n    unsigned long stored = djb2(\"S3cure!\");\n    unsigned long typed  = djb2(\"s3cure!\");\n\n    if (stored = typed)\n        printf(\"Login OK\\n\");\n    else\n        printf(\"Login Failed\\n\");\n    return 0;\n}",
    "options": [
      "It is a compile error",
      "It assigns instead of comparing, so any non-zero hash prints Login OK even for the wrong password",
      "It correctly prints Login Failed",
      "It crashes at runtime"
    ],
    "correctIndex": 1,
    "points": 80,
    "negativePoints": 0,
    "explanation": "= stores typed into stored, and the result is non-zero (true). Use == so that \"s3cure!\" is rejected.",
    "lockOptions": false
  },
  {
    "stage": 2,
    "category": "Medium · Role Permission Switch",
    "prompt": "With role = 1, what does the given program print?",
    "code": "// Program 6: Role Permission Switch\n// Goal: Each role gets exactly ONE permission: 1 = delete, 2 = write, 3 = read.\n// Expected output for role 1: R=0 W=0 D=1\n\n#include <stdio.h>\n\n/* Grants permissions for ONE role only:\n   1 = admin   -> delete only\n   2 = editor  -> write only\n   3 = viewer  -> read only */\nint main(void) {\n    int role = 1;\n    int canRead = 0, canWrite = 0, canDelete = 0;\n\n    switch (role) {\n        case 1:\n            canDelete = 1;\n        case 2:\n            canWrite = 1;\n        case 3:\n            canRead = 1;\n        default:\n            printf(\"Unknown role\\n\");\n    }\n\n    printf(\"R=%d W=%d D=%d\\n\", canRead, canWrite, canDelete);\n    return 0;\n}",
    "options": [
      "Unknown role, then R=1 W=1 D=1",
      "R=0 W=0 D=1",
      "R=1 W=0 D=0",
      "Unknown role, then R=0 W=0 D=0"
    ],
    "correctIndex": 0,
    "points": 50,
    "negativePoints": 0,
    "explanation": "No case has a break, so execution falls through case 2, case 3 and default, setting every flag and printing the default message.",
    "lockOptions": false
  },
  {
    "stage": 2,
    "category": "Medium · Role Permission Switch",
    "prompt": "Which fix gives role 1 only the delete permission?",
    "code": "// Program 6: Role Permission Switch\n// Goal: Each role gets exactly ONE permission: 1 = delete, 2 = write, 3 = read.\n// Expected output for role 1: R=0 W=0 D=1\n\n#include <stdio.h>\n\n/* Grants permissions for ONE role only:\n   1 = admin   -> delete only\n   2 = editor  -> write only\n   3 = viewer  -> read only */\nint main(void) {\n    int role = 1;\n    int canRead = 0, canWrite = 0, canDelete = 0;\n\n    switch (role) {\n        case 1:\n            canDelete = 1;\n        case 2:\n            canWrite = 1;\n        case 3:\n            canRead = 1;\n        default:\n            printf(\"Unknown role\\n\");\n    }\n\n    printf(\"R=%d W=%d D=%d\\n\", canRead, canWrite, canDelete);\n    return 0;\n}",
    "options": [
      "Move default to the top of the switch",
      "Change switch (role) to switch (1)",
      "Add break; at the end of each case",
      "Initialise canRead and canWrite to -1"
    ],
    "correctIndex": 2,
    "points": 50,
    "negativePoints": 0,
    "explanation": "A missing break is a common privilege-escalation bug: lower-privilege code runs for the wrong role.",
    "lockOptions": false
  },
  {
    "stage": 2,
    "category": "Hard · IP Blocklist Lookup",
    "prompt": "On a 64-bit system, what does sizeof(list) / sizeof(list[0]) evaluate to inside isBlocked?",
    "code": "// Program 7: IP Blocklist Lookup\n// Goal: isBlocked returns 1 if the IP is on the 4-entry blocklist.\n// Expected output: 1 (10.0.0.5 is listed), then 0 (99.1.1.1 is not)\n\n#include <stdio.h>\n#include <string.h>\n\n/* Returns 1 if ip is on the blocklist */\nint isBlocked(const char *ip, const char *list[]) {\n    int count = sizeof(list) / sizeof(list[0]);\n    for (int i = 0; i < count; i++)\n        if (strcmp(ip, list[i]) == 1)\n            return 1;\n    return 0;\n}\n\nint main(void) {\n    const char *blocklist[] = {\"203.0.113.7\", \"172.16.4.9\", \"192.168.1.66\", \"10.0.0.5\"};\n    printf(\"%d\\n\", isBlocked(\"10.0.0.5\", blocklist));\n    printf(\"%d\\n\", isBlocked(\"99.1.1.1\", blocklist));\n    return 0;\n}",
    "options": [
      "1, because inside the function list is a pointer (8 bytes), not the array",
      "4",
      "16",
      "0"
    ],
    "correctIndex": 0,
    "points": 80,
    "negativePoints": 0,
    "explanation": "Arrays decay to pointers when passed to a function. Count the elements in main and pass the count as a parameter.",
    "lockOptions": false
  },
  {
    "stage": 2,
    "category": "Hard · IP Blocklist Lookup",
    "prompt": "Why is strcmp(ip, list[i]) == 1 the wrong test for a match?",
    "code": "// Program 7: IP Blocklist Lookup\n// Goal: isBlocked returns 1 if the IP is on the 4-entry blocklist.\n// Expected output: 1 (10.0.0.5 is listed), then 0 (99.1.1.1 is not)\n\n#include <stdio.h>\n#include <string.h>\n\n/* Returns 1 if ip is on the blocklist */\nint isBlocked(const char *ip, const char *list[]) {\n    int count = sizeof(list) / sizeof(list[0]);\n    for (int i = 0; i < count; i++)\n        if (strcmp(ip, list[i]) == 1)\n            return 1;\n    return 0;\n}\n\nint main(void) {\n    const char *blocklist[] = {\"203.0.113.7\", \"172.16.4.9\", \"192.168.1.66\", \"10.0.0.5\"};\n    printf(\"%d\\n\", isBlocked(\"10.0.0.5\", blocklist));\n    printf(\"%d\\n\", isBlocked(\"99.1.1.1\", blocklist));\n    return 0;\n}",
    "options": [
      "strcmp returns 1 for a match, but only on Windows",
      "strcmp compares string lengths, not characters",
      "strcmp returns true or false like a bool",
      "strcmp returns 0 when the strings are equal; a positive value only means ip sorts after list[i]"
    ],
    "correctIndex": 3,
    "points": 80,
    "negativePoints": 0,
    "explanation": "strcmp's non-zero results only give the sort order and can be any positive or negative number, so == 1 never reliably means a match. Use == 0.",
    "lockOptions": false
  },
  {
    "stage": 2,
    "category": "Hard · Wallet Withdrawal",
    "prompt": "What does the given program print?",
    "code": "// Program 8: Wallet Withdrawal\n// Goal: Must refuse any withdrawal larger than the balance.\n// Expected output: Insufficient funds\n\n#include <stdio.h>\n\n/* Wallet withdrawal: refuse any withdrawal larger than the balance */\nint main(void) {\n    unsigned int balance = 100;\n    unsigned int amount = 150;\n\n    if (balance - amount >= 0) {\n        balance = balance - amount;\n        printf(\"Approved. Balance: %u\\n\", balance);\n    } else {\n        printf(\"Insufficient funds\\n\");\n    }\n    return 0;\n}",
    "options": [
      "Insufficient funds",
      "Approved. Balance: 4294967246",
      "Approved. Balance: -50",
      "It does not compile"
    ],
    "correctIndex": 1,
    "points": 80,
    "negativePoints": 0,
    "explanation": "100u - 150u wraps around to 4294967246, which is >= 0, so the bad withdrawal is approved.",
    "lockOptions": false
  },
  {
    "stage": 2,
    "category": "Hard · Wallet Withdrawal",
    "prompt": "Which condition correctly refuses the withdrawal?",
    "code": "// Program 8: Wallet Withdrawal\n// Goal: Must refuse any withdrawal larger than the balance.\n// Expected output: Insufficient funds\n\n#include <stdio.h>\n\n/* Wallet withdrawal: refuse any withdrawal larger than the balance */\nint main(void) {\n    unsigned int balance = 100;\n    unsigned int amount = 150;\n\n    if (balance - amount >= 0) {\n        balance = balance - amount;\n        printf(\"Approved. Balance: %u\\n\", balance);\n    } else {\n        printf(\"Insufficient funds\\n\");\n    }\n    return 0;\n}",
    "options": [
      "if (balance - amount > 0)",
      "if ((int)amount - balance >= 0)",
      "if (amount <= balance)",
      "if (balance >= 0)"
    ],
    "correctIndex": 2,
    "points": 80,
    "negativePoints": 0,
    "explanation": "An unsigned value is never negative, so compare before subtracting. The other options still wrap or are always true.",
    "lockOptions": false
  },
  {
    "stage": 2,
    "category": "Hard · File Permission Bits",
    "prompt": "Why does the program print Execution allowed even though perms has no EXEC bit?",
    "code": "// Program 9: File Permission Bits\n// Goal: Execution is allowed only if the EXEC bit is set. WRITE is then revoked.\n// Expected output: Execution denied, then perms = 1\n\n#include <stdio.h>\n\n#define PERM_READ   1   /* 001 */\n#define PERM_WRITE  2   /* 010 */\n#define PERM_EXEC   4   /* 100 */\n\n/* A file may be executed only if the user has the EXEC bit */\nint main(void) {\n    int perms = PERM_READ | PERM_WRITE;   /* no EXEC */\n\n    if (perms & PERM_EXEC == PERM_EXEC)\n        printf(\"Execution allowed\\n\");\n    else\n        printf(\"Execution denied\\n\");\n\n    perms = perms & PERM_WRITE;           /* revoke WRITE */\n    printf(\"perms = %d\\n\", perms);\n    return 0;\n}",
    "options": [
      "PERM_EXEC is defined as 1",
      "== binds tighter than &, so it computes perms & (4 == 4), which is perms & 1 = 1 (true)",
      "| sets every bit to 1",
      "if treats any int as false"
    ],
    "correctIndex": 1,
    "points": 80,
    "negativePoints": 0,
    "explanation": "Operator precedence: write (perms & PERM_EXEC) == PERM_EXEC.",
    "lockOptions": false
  },
  {
    "stage": 2,
    "category": "Hard · File Permission Bits",
    "prompt": "Which statement revokes WRITE while keeping READ, so perms becomes 1?",
    "code": "// Program 9: File Permission Bits\n// Goal: Execution is allowed only if the EXEC bit is set. WRITE is then revoked.\n// Expected output: Execution denied, then perms = 1\n\n#include <stdio.h>\n\n#define PERM_READ   1   /* 001 */\n#define PERM_WRITE  2   /* 010 */\n#define PERM_EXEC   4   /* 100 */\n\n/* A file may be executed only if the user has the EXEC bit */\nint main(void) {\n    int perms = PERM_READ | PERM_WRITE;   /* no EXEC */\n\n    if (perms & PERM_EXEC == PERM_EXEC)\n        printf(\"Execution allowed\\n\");\n    else\n        printf(\"Execution denied\\n\");\n\n    perms = perms & PERM_WRITE;           /* revoke WRITE */\n    printf(\"perms = %d\\n\", perms);\n    return 0;\n}",
    "options": [
      "perms = perms & PERM_WRITE;",
      "perms = perms | PERM_WRITE;",
      "perms = perms ^ PERM_READ;",
      "perms = perms & ~PERM_WRITE;"
    ],
    "correctIndex": 3,
    "points": 80,
    "negativePoints": 0,
    "explanation": "& ~BIT clears one bit. & BIT keeps only that bit (gives 2), | sets it, and ^ PERM_READ removes READ instead.",
    "lockOptions": false
  },
  {
    "stage": 2,
    "category": "Hard · Security Logger",
    "prompt": "What vulnerability is in logEvent?",
    "code": "// Program 10: Security Logger\n// Goal: Writes a user-supplied message to the log exactly as typed.\n// Expected output: [LOG] Scan finished: 100%s complete %x\n\n#include <stdio.h>\n\n/* Writes a user-supplied message into the security log */\nvoid logEvent(const char *userMsg) {\n    printf(\"[LOG] \");\n    printf(userMsg);\n    printf(\"\\n\");\n}\n\nint main(void) {\n    logEvent(\"Scan finished: 100%s complete %x\");\n    return 0;\n}",
    "options": [
      "SQL injection",
      "Integer overflow in printf",
      "Format string vulnerability: user text is used as the printf format, so %s and %x read memory from the stack",
      "Use-after-free"
    ],
    "correctIndex": 2,
    "points": 80,
    "negativePoints": 0,
    "explanation": "printf(userMsg) treats % sequences in the input as format specifiers. Attackers use this to leak and even write memory.",
    "lockOptions": false
  },
  {
    "stage": 2,
    "category": "Hard · Security Logger",
    "prompt": "Which line fixes it?",
    "code": "// Program 10: Security Logger\n// Goal: Writes a user-supplied message to the log exactly as typed.\n// Expected output: [LOG] Scan finished: 100%s complete %x\n\n#include <stdio.h>\n\n/* Writes a user-supplied message into the security log */\nvoid logEvent(const char *userMsg) {\n    printf(\"[LOG] \");\n    printf(userMsg);\n    printf(\"\\n\");\n}\n\nint main(void) {\n    logEvent(\"Scan finished: 100%s complete %x\");\n    return 0;\n}",
    "options": [
      "printf(\"%s\", userMsg);",
      "printf(userMsg, \"%s\");",
      "printf(\"%d\", userMsg);",
      "puts(\"%s\", userMsg);"
    ],
    "correctIndex": 0,
    "points": 80,
    "negativePoints": 0,
    "explanation": "Always use a fixed format string and pass the user data as an argument.",
    "lockOptions": false
  }
];

export const DEFAULT_QUESTION_BANK: McqQuestionDoc[] = SEED.map((q, idx) => {
  const stage = q.stage ?? 1;
  const n = SEED.slice(0, idx + 1).filter((x) => (x.stage ?? 1) === stage).length;
  return { ...q, id: stage === 1 ? `q${n}` : `s2q${n}`, position: idx + 1, isActive: true };
});
