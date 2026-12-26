import mongoose from 'mongoose';
import dotenv from 'dotenv';
import User from './src/models/User.js';

dotenv.config();

async function run() {
    const username = process.argv[2];
    const rawPassword = process.argv[3];

    if (!username || !rawPassword) {
        console.error('Fehler: Bitte Benutzername und Passwort als Argumente übergeben.');
        console.error('Verwendung: node update-pass.js <username> <password>');
        process.exit(1);
    }

    if (!process.env.MONGODB_URI) {
        console.error('Fehler: MONGODB_URI muss in der Umgebung oder .env gesetzt sein.');
        process.exit(1);
    }

    try {
        await mongoose.connect(process.env.MONGODB_URI);

        // User model hashes passwordHash automatically in its pre('save') hook
        const user = await User.findOne({ username });
        if (!user) {
            console.error(`Fehler: Benutzer '${username}' wurde nicht in der Datenbank gefunden.`);
            process.exitCode = 1;
            return;
        }

        user.passwordHash = rawPassword;
        await user.save();
        console.log(`Passwort für '${username}' wurde erfolgreich aktualisiert.`);
    } catch (err) {
        console.error('Fehler:', err.message);
        process.exitCode = 1;
    } finally {
        await mongoose.disconnect();
    }
}

run();
